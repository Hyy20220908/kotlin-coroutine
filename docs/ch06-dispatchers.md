# 第 6 章 调度器：协程在哪里跑

> **本章回答的问题**：协程代码最终落在哪个线程上，谁决定的？

第 2 章说协程是"任务单"，调度器是"派单员"。这一章把派单员请上台：你的每一行协程代码，最终都要落在某个具体的线程上执行，而决定"落在哪个线程"的，就是调度器。用错调度器，轻则性能浪费，重则主线程卡死。这一章讲清四个内置调度器的边界，以及一个流传极广的危险误解。

::: l1
## L1 直觉层：四个派单员，各管一摊

接着第 2 章的外卖站比喻。站里有四个派单员，各管一类活：

- **Default（后厨派单员）**：管"算力活"。切菜、炒菜、颠勺——纯动手、不等人的活。他手下的骑手数量 = 厨房的灶台数（CPU 核数），因为算力活再多骑手也没用，灶台就那么多。
- **IO（外卖站派单员）**：管"等人的活"。等商家出餐、等顾客开门——大部分时间在等。他手下骑手可以配很多（默认 64 个），因为等待不占灶台，多派几个骑手出去等，效率高。
- **Main（前台派单员）**：管"门面活"。只有他能碰收银台和店面（UI）。全店只有一个前台，所有门面活都得排他这一个。
- **Unconfined（不靠谱派单员）**："随便谁有空谁上"。没有固定归属，第一个骑手接到就一直干到下一个等待点。看着灵活，实则没法预测——正经店不用他。

记住这个分工的核心逻辑：**按"任务的性质"分配线程，不是按"任务的数量"。** 算力活给 Default（线程数贴着 CPU 核数），等待活给 IO（线程可以多配），UI 活只能给 Main（独一份）。这就是为什么你不能"所有任务都丢给一个调度器"。
:::

::: l2
## L2 机制层：四个调度器的行为边界

**`Dispatchers.Default`：CPU 密集型。** 底层线程池大小 = CPU 核数（最少 2）。适合纯计算：排序、解析大 JSON、图像处理、加解密。把等待型任务（网络、IO）放这里是浪费——线程被等待占住，算力活反而排不上队。

**`Dispatchers.IO`：IO / 阻塞等待型。** 底层线程池默认上限 64（可配）。适合网络请求、数据库读写、文件操作——这些活的特点是"大部分时间在等响应"，线程多数时候是挂着的，所以多配线程能提高吞吐。

**`Dispatchers.Main`：Android 主线程。** 就是 UI 线程。所有碰 View 的操作必须在这里。底层是 `Handler(Looper.getMainLooper())` 的封装——"切到 Main"本质是往主线程的消息队列 post 一条消息。

**`Dispatchers.Unconfined`：不指定。** 启动后在当前线程直接跑，直到第一个挂起点；恢复后跑在"恢复它的那个线程"上——完全不可预测。**生产代码别用**，它的主要价值在少数框架内部和测试场景。

**`withContext` 切换有真实成本。** 每次 `withContext(Dispatchers.X)` 都是两次调度：挂起当前协程、用新调度器恢复；完事再挂起、用旧调度器恢复。所以：

```kotlin
// 反例：循环里反复切，每次迭代两次调度，纯属浪费
list.forEach { item ->
    withContext(Dispatchers.IO) { saveItem(item) }
}

// 正例：切一次，整批在 IO 里跑完
withContext(Dispatchers.IO) {
    list.forEach { item -> saveItem(item) }
}
```

**怎么选？一句话决策**：碰 UI → Main；纯计算 → Default；网络/数据库/文件 → IO；Unconfined 忘掉它。拿不准就 Default，错了也只是性能问题，不会出事故（不像把耗时活放 Main 会 ANR）。
:::

::: l3
## L3 本质层：IO 与 Default 共享一个池，Main 是一条消息

**`Dispatchers.IO` 的真相：它和 Default 共享同一个底层线程池。** 这是最容易被误解的一点。很多人以为 IO 和 Default 是两个独立的池子，其实不是——它们背后是同一个 `CoroutineScheduler`，IO 只是在这个共享池上加了"弹性配额"。

机制是这样的：Default 的并发度被限制在 CPU 核数（算力活的最优并发度）。当你往 IO 提交任务时，调度器允许**突破这个限制**，额外创建线程（最多到 IO 的上限 64）来跑这些"多半在等"的任务。这是一种**任务窃取（work-stealing）**设计：IO 线程空闲时还能帮 Default 干活，反之亦然。所以"IO 为什么能超过 CPU 核数并发"的答案是——它和 Default 共享池，但有独立的、更高的配额上限。

**为什么这样设计？** 回到第 1 章那句"JVM 没有真异步"。IO 任务底层还是线程在等（等 socket、等磁盘），既然等待会占住线程，那就多配一些线程来"分摊等待"。IO 调度器的本质，就是**用一个弹性线程池，去模拟"异步 IO"的吞吐**。它没有消除等待，只是把等待摊到了更多线程上。

**`Dispatchers.Main` 的真相：一次 `Handler.post`。** "切回主线程"听起来玄乎，底层朴素得很——`Dispatchers.Main` 的 `dispatch()` 方法，就是 `Handler(Looper.getMainLooper()).post { 恢复协程 }`。主线程的 Looper 循环不断从消息队列取消息执行，你的协程恢复体就是被 post 进去的一条消息。所以"协程在主线程跑"和"Handler.post 一个 Runnable"在机制上是同一回事，协程只是把它包装进了挂起/恢复的框架里。

理解这两层真相的意义：**调度器不是魔法，是对线程池和消息队列的封装。** Default 是贴核数的计算池，IO 是共享池上的弹性配额，Main 是主线程消息队列。看穿了这三层，你对"协程在哪跑"就再没有任何黑盒。

---

**再往下钻一层：CoroutineScheduler 的任务窃取机制。** Default 和 IO 共享的那个池叫 `CoroutineScheduler`（kotlinx.coroutines 1.10.x），它的核心是一个**工作窃取（work-stealing）线程池**：

```kotlin
// CoroutineScheduler 的关键结构（人话版）
class CoroutineScheduler {
    val globalQueue: GlobalQueue              // 全局队列：新任务先进这里
    val workers: Array<Worker>                // 工作线程数组（大小 = CPU 核数）

    inner class Worker : Thread {
        val localQueue: LocalQueue            // 每个 Worker 自己的本地队列
        // Worker 干活时：先取本地队列 → 空了取全局队列 → 还空就"偷"别的 Worker 的本地队列
    }
}
```

**任务窃取是怎么回事？** 每个 Worker 线程有自己的本地队列（减少竞争），新任务先进全局队列，再被分配到某个 Worker 的本地队列。Worker 干活时的取任务顺序是：**先取自己本地队列 → 空了取全局队列 → 还空就从别的 Worker 的本地队列"偷"一半任务过来。** 这个"偷"字是精髓——它让闲的 Worker 主动去帮忙的 Worker 分担，整个池的负载自动均衡，不需要中心化的调度。

<svg viewBox="0 0 800 420" xmlns="http://www.w3.org/2000/svg" style="max-width: 100%; height: auto; background: var(--vp-c-bg-soft); border-radius: 8px; padding: 16px;">
  <defs>
    <marker id="arr" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
      <polygon points="0 0, 10 3, 0 6" fill="var(--vp-c-text-2)" />
    </marker>
  </defs>
  
  <text x="400" y="30" text-anchor="middle" font-size="16" font-weight="600" fill="var(--vp-c-text-1)">CoroutineScheduler 任务窃取流程</text>
  
  <!-- 全局队列 -->
  <rect x="280" y="60" width="240" height="60" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b" stroke-width="2"/>
  <text x="400" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">全局队列 (GlobalQueue)</text>
  <text x="400" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">新任务先进这里</text>
  
  <!-- Worker 1 -->
  <rect x="80" y="180" width="180" height="100" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="170" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">Worker 1 (线程)</text>
  <rect x="100" y="220" width="140" height="40" rx="4" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1"/>
  <text x="170" y="237" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">本地队列</text>
  <text x="170" y="252" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">任务 A, B, C</text>
  
  <!-- Worker 2 -->
  <rect x="310" y="180" width="180" height="100" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="400" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">Worker 2 (线程)</text>
  <rect x="330" y="220" width="140" height="40" rx="4" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1"/>
  <text x="400" y="237" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">本地队列</text>
  <text x="400" y="252" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">任务 D, E</text>
  
  <!-- Worker 3 (空闲) -->
  <rect x="540" y="180" width="180" height="100" rx="8" fill="#8b5cf6" opacity="0.15" stroke="#8b5cf6" stroke-width="2"/>
  <text x="630" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">Worker 3 (线程)</text>
  <rect x="560" y="220" width="140" height="40" rx="4" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1"/>
  <text x="630" y="237" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">本地队列</text>
  <text x="630" y="252" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">(空)</text>
  
  <!-- 箭头：全局队列 → Worker 本地队列 -->
  <line x1="340" y1="120" x2="200" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arr)"/>
  <line x1="400" y1="120" x2="400" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arr)"/>
  <line x1="460" y1="120" x2="600" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arr)"/>
  <text x="270" y="145" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">分配任务</text>
  
  <!-- 取任务顺序说明 -->
  <rect x="80" y="320" width="640" height="80" rx="8" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1.5"/>
  <text x="400" y="345" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-1)">Worker 取任务顺序</text>
  <text x="400" y="365" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">1️⃣ 先取自己本地队列 → 2️⃣ 空了取全局队列 → 3️⃣ 还空就"偷"别的 Worker 的本地队列</text>
  
  <!-- 偷任务箭头 -->
  <line x1="630" y1="280" x2="630" y2="310" stroke="#8b5cf6" stroke-width="2" stroke-dasharray="4,4" marker-end="url(#arr)"/>
  <line x1="630" y1="310" x2="200" y2="310" stroke="#8b5cf6" stroke-width="2" stroke-dasharray="4,4"/>
  <line x1="200" y1="310" x2="200" y2="280" stroke="#8b5cf6" stroke-width="2" stroke-dasharray="4,4" marker-end="url(#arr)"/>
  <text x="415" y="305" text-anchor="middle" font-size="10" fill="#8b5cf6" font-weight="600">Worker 3 空闲 → 偷 Worker 1 的一半任务</text>
</svg>

**IO 的弹性配额是怎么实现的？** `Dispatchers.IO` 在这个共享池上加了一层"配额计数"：

```kotlin
// Dispatchers.IO 的人话版
object IO : CoroutineDispatcher() {
    private val elasticScheduler = CoroutineScheduler().apply {
        // IO 的并发度上限 = max(64, CPU 核数)，且可以突破 Default 的核数限制
        corePoolSize = CPU_COUNT
        maxPoolSize = max(64, CPU_COUNT)   // 弹性上限
    }
}
```

当你往 IO 提交任务时，如果 Default 的 Worker 都在忙，IO 会**额外创建 Worker**（最多到 64），专门跑这些"多半在等"的任务。这些额外的 Worker 空闲时，也能通过任务窃取帮 Default 干活——**这就是"共享池 + 弹性配额"的物理实现**：不是两个池，是一个池上的两种配额策略。

**`Main.immediate` 的 `isDispatchNeeded` 判断。** `Main` 和 `Main.immediate` 的差别，就在一个方法：

```kotlin
// Main 的 dispatch：无条件 post
override fun dispatch(context: CoroutineContext, block: Runnable) {
    handler.post(block)   // 不管你在哪，都排到主线程消息队列尾部
}

// Main.immediate 的 isDispatchNeeded + dispatch
override fun isDispatchNeeded(context: CoroutineContext): Boolean {
    // 已在主线程？不需要 dispatch（返回 false，直接执行）
    return !isMainThread()
}
override fun dispatch(context: CoroutineContext, block: Runnable) {
    handler.post(block)   // 不在主线程才 post
}
```

`isDispatchNeeded` 是调度器的"是否需要切换"判断。`Main.immediate` 在这里做了优化：**已在主线程就返回 false（不用切，直接跑），不在主线程才 post。** 这一行判断，省掉了"已在主线程还白排一次队"的浪费——这就是第 12 章说的"Main.immediate 的已在主线程就不再排队优化"的源码实现。
:::

::: myth
**"阻塞代码包一层 withContext(Dispatchers.IO) 就没事了。"**

这是最危险的误解之一，因为它"半对"——对到让你放松警惕，错到让你线上翻车。

对的部分：对于**正常的 IO 等待**（网络、数据库这种"线程挂着等响应"的场景），`withContext(Dispatchers.IO)` 确实是正确解法——IO 池就是为此设计的。

错的部分：对于**真阻塞**（`Thread.sleep`、死循环、synchronized 抢锁、native 调用卡住），IO 池**救不了你**。真阻塞是"线程被死死占住、既不让出也不结束"，它会实打实地消耗 IO 池的线程。IO 池上限 64 个线程，如果你有 64 个真阻塞任务同时进来，**整个 IO 池被拖死**——之后所有正常的网络请求、数据库操作全都排不上队，App 全面卡死。

```kotlin
// 灾难现场：64 个这样的协程，IO 池全军覆没
withContext(Dispatchers.IO) {
    Thread.sleep(60000)   // 真阻塞：线程被占死 60 秒，IO 池线程 -1
}
```

一句话：**IO 调度器治的是"等待"，不是"阻塞"。** 等待是"线程挂着但随时能被唤醒"，阻塞是"线程被占死"。前者 IO 池能靠多配线程分摊，后者多少线程都不够填。遇到真阻塞（比如某个第三方 SDK 的同步调用），正确做法是隔离——给它一个独立的、专门的线程池，别让它污染公共的 IO 池。
:::

::: interview
**开场问法**："Dispatchers.IO 和 Default 有什么区别？"

**追问链**（也是你的自检清单）：

1. 线程池各多大？——Default = CPU 核数，IO 默认上限 64。
2. IO 为什么能超过 CPU 核数并发？——它和 Default 共享底层池，但有独立的更高配额（任务窃取设计）。
3. 把阻塞任务全放 IO 是不是就没问题？——不是。真阻塞（sleep/死循环/抢锁）会占死线程，64 个就把 IO 池拖死。
4. Main.immediate 和 Main 差在哪？——immediate 在"已在主线程"时直接执行、不再 post 排队；Main 无条件 post 到消息队列尾部。
5. Default 能跑 IO 任务吗？——能跑但浪费：IO 等待会占住 Default 那贴核数的宝贵线程，拖垮算力任务。

**两类回答的分水岭**：背书式回答能背"Default 给 CPU、IO 给 IO、Main 给 UI"——但第 2 问（共享池）和第 3 问（真阻塞拖死 IO 池）是分水岭，靠背的人对调度器的理解停留在"三个独立池子"的错误画面上。理解式回答的特征：能讲清 IO 和 Default 共享池 + 弹性配额的机制，能指出"IO 治等待不治阻塞"，还知道 Main 底层是 Handler.post。能聊到 Main.immediate 这个细节的，说明真在生产里用过。
:::

## 动手跑一下

亲手看"调度器决定线程"：下面这段在三个调度器间切换，打印每段代码所在的线程名。观察 Default 和 IO 的线程名规律（Default 是 `DefaultDispatcher-worker-N`，IO 也是 worker 但编号可能更高——因为它们共享池）：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    println("runBlocking @ " + Thread.currentThread().name)
    withContext(Dispatchers.Default) {
        println("Default @ " + Thread.currentThread().name)
    }
    withContext(Dispatchers.IO) {
        println("IO @ " + Thread.currentThread().name)
    }
    launch(Dispatchers.Default) {
        println("另一个 Default @ " + Thread.currentThread().name)
    }.join()
}</code></pre>
</div>

---

**本章小结**：调度器决定协程落在哪个线程——Default 贴 CPU 核数管算力、IO 弹性扩容管等待、Main 是主线程消息队列、Unconfined 别用。IO 和 Default 共享底层池（弹性配额 + 任务窃取），Main 底层是 Handler.post。记住铁律：IO 治等待不治阻塞，真阻塞要隔离。下一章进入协程的"生死"：取消与异常，看协程怎么体面地死。
