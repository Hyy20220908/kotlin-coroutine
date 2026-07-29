# 第 4 章 结构化并发：协程的灵魂

> **本章回答的问题**：凭什么说 Kotlin 协程是并发范式的一次升级？

前三章是"术"，这一章是"道"。如果只让我挑一个特性来回答"Kotlin 协程和 Go、Java 线程、RxJava 的本质区别是什么"，答案不是挂起、不是轻量，而是**结构化并发（Structured Concurrency）**。它是 Kotlin 协程的灵魂，也是这套体系里设计哲学浓度最高的一章。理解了它，你就理解了为什么 Kotlin 协程是"代差"，而不是"改进"。

::: l1
## L1 直觉层：公司没有孤儿员工

把协程想象成一家公司的员工，公司是一棵组织树：

- 每个员工（协程）都挂在某个部门（作用域 CoroutineScope）下面，部门又挂在大部门下面，一直挂到 CEO（根作用域）。
- **铁律：部门裁撤，全员解散。** 公司砍掉一个部门，这个部门里所有员工、所有子部门，必须全部清退，一个不留。不存在"部门没了，员工还在外面自己跑"的孤儿。

这条铁律解决的是并发编程里最古老、最脏的问题：**任务泄漏**。

看反面教材。`GlobalScope` 是一个"没有爹"的作用域，用它启动的协程不属于任何部门——它是**外包黑工**：公司倒闭了他还在跑，页面销毁了他还在请求网络，没人管得了他。

```kotlin
// 反面教材：页面销毁后，这个协程还在跑
fun loadData() {
    GlobalScope.launch {          // 黑工，没有爹
        val data = api.getData()  // 页面早关了，请求还在飞
        updateUI(data)            // 往一个死掉的页面上写数据 → 崩溃或泄漏
    }
}
```

而结构化并发的世界里，每个协程都有爹，爹死子亡，自动的：

```kotlin
// 正确姿势：挂在 viewModelScope 这个"部门"下
fun loadData() {
    viewModelScope.launch {       // 有爹的员工
        val data = api.getData()
        updateUI(data)
    }
}
// ViewModel 销毁 → viewModelScope 自动取消 → 里面所有协程全部陪葬
```

一句话：**结构化并发 = 每个协程都有爹，爹死子亡，不留孤儿。** 这不是一个"最佳实践建议"，是语言层面强制的结构。
:::

::: l2
## L2 机制层：两个 scope 函数，两种"连坐"策略

结构化并发落地到代码，靠两个核心函数。它们都"创建一个子作用域并等它里面的协程跑完"，区别只在**一个孩子失败时，要不要株连全家**。

**`coroutineScope`：一个失败，全树取消。** 这是默认的、也是大多数场景该用的。它启动的子协程里，任何一个抛异常失败，整个作用域（包括其他正在跑的兄弟协程）全部取消，异常向上抛。适合"一荣俱荣、一损俱损"的任务组——比如"并发拉三个接口，任何一个失败整个页面就失败"：

```kotlin
suspend fun loadPage(): Page = coroutineScope {
    val user = async { api.getUser() }      // 子任务 1
    val feed = async { api.getFeed() }      // 子任务 2
    val ads = async { api.getAds() }        // 子任务 3
    // 任何一个失败 → 其余两个自动取消，异常抛给调用方
    Page(user.await(), feed.await(), ads.await())
}
```

**`supervisorScope`：孩子失败不株连。** 子协程各自独立，一个挂了不影响兄弟。适合"彼此独立、互不影响"的任务组——比如一个 dashboard 上几个互不相干的卡片，一个卡片加载失败不该带崩其他卡片：

```kotlin
suspend fun loadDashboard() = supervisorScope {
    val cards = listOf("推荐", "关注", "热门").map { tab ->
        async { loadCard(tab) }   // 某个卡片失败，不影响其他卡片
    }
    cards.mapNotNull { it.runCatching { await() }.getOrNull() }  // 失败的卡片降级为 null
}
```

**看一个真实的泄漏现场**，感受"没有结构化"的代价。这段代码在页面销毁后，网络请求还在跑：

```kotlin
class BadActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 灾难写法：裸开一个管不住的协程
        GlobalScope.launch {
            val data = api.slowRequest()   // 10 秒的慢请求
            textView.text = data           // 用户 2 秒就退出了页面
        }                                // 8 秒后：往死掉的 textView 写 → 崩溃/泄漏
    }
}
```

问题不是"忘了取消"，是**根本没有一个机制让你能可靠地取消**。你得手动存 Job、在 onDestroy 里 cancel、还得保证每个分支都存了——只要漏一个，泄漏一个。结构化并发把这个"人肉管理"变成了"结构保证"：换 `lifecycleScope`，页面销毁自动全取消，一行管理代码都不用写。
:::

::: l3
## L3 本质层：GC 思想在并发领域的重演

现在站到最高处，看结构化并发的历史定位。这是我认为整个 Kotlin 协程设计里最深的一层，也是市面上几乎没人讲透的一层。

**编程语言的演进史，就是一部"把易错的手动管理，变成结构强制保证"的历史。** 看三条平行线：

| 领域 | 手动时代 | 易错点 | 结构化之后 |
|---|---|---|---|
| 内存 | 手动 `malloc`/`free` | 忘了 free → 泄漏；free 两次 → 崩溃 | **GC**：对象无人引用自动回收 |
| 资源 | 手动 `open`/`close` | 忘了 close → 句柄泄漏 | **try-with-resources / use**：出作用域自动关 |
| 并发 | 裸 `Thread` / 回调 | 任务没人管 → 泄漏、孤儿任务 | **结构化并发**：出作用域自动取消 |

看出规律了吗？**每一次升级，都是把"程序员必须记得做某事"变成"结构自动保证某事"。** GC 让你不用记得 free，try-with-resources 让你不用记得 close，结构化并发让你不用记得 cancel。人是最不可靠的，凡是靠"记得"来维持的正确性，迟早会在某个深夜的生产环境崩给你看。结构化并发把"任务的生命周期管理"从程序员的记忆力，移交给了代码的作用域结构。

**这就是 Kotlin 协程相对 Go goroutine、Java 线程、RxJava 的本质性代差。** Go 的 goroutine 是"发射后飘在天上"，你得自己用 channel + WaitGroup 人肉管理生命周期；RxJava 用 `CompositeDisposable` 手动登记每一个订阅，add 漏一个就泄漏一个——它们都把"管理任务"的责任留给了人。Kotlin 协程是第一个把"任务必须挂在作用域树上"做成语言级强制的。

**底层是怎么实现的？** 一棵 **Job 树**。每个 Job 持有父 Job 的引用，父 Job 持有所有子 Job 的列表。取消一个 Job 时，它先取消自己，再递归取消所有子 Job——这就是"爹死子亡"的物理实现。`coroutineScope` 和 `supervisorScope` 的区别，底层只是子 Job 的类型不同（前者孩子的失败会传播给父，后者不会），但"父子引用"这棵树的结构是一样的。

<svg viewBox="0 0 800 400" xmlns="http://www.w3.org/2000/svg" style="max-width: 100%; height: auto; background: var(--vp-c-bg-soft); border-radius: 8px; padding: 16px;">
  <defs>
    <marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
      <polygon points="0 0, 10 3, 0 6" fill="var(--vp-c-text-2)" />
    </marker>
  </defs>
  
  <text x="400" y="30" text-anchor="middle" font-size="16" font-weight="600" fill="var(--vp-c-text-1)">Job 树：父子引用与取消传播</text>
  
  <!-- 根 Job -->
  <rect x="320" y="60" width="160" height="60" rx="8" fill="#8b5cf6" opacity="0.15" stroke="#8b5cf6" stroke-width="2"/>
  <text x="400" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">根 Job</text>
  <text x="400" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">viewModelScope</text>
  
  <!-- 子 Job 1 -->
  <rect x="120" y="180" width="140" height="60" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="190" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">子 Job 1</text>
  <text x="190" y="225" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">launch { 请求A }</text>
  
  <!-- 子 Job 2 -->
  <rect x="330" y="180" width="140" height="60" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="400" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">子 Job 2</text>
  <text x="400" y="225" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">launch { 请求B }</text>
  
  <!-- 子 Job 3 -->
  <rect x="540" y="180" width="140" height="60" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="610" y="205" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">子 Job 3</text>
  <text x="610" y="225" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">launch { 请求C }</text>
  
  <!-- 父子引用箭头（根→子） -->
  <line x1="360" y1="120" x2="220" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrow)"/>
  <text x="270" y="145" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">父持有子列表</text>
  
  <line x1="400" y1="120" x2="400" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrow)"/>
  
  <line x1="440" y1="120" x2="580" y2="180" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrow)"/>
  
  <!-- 子父引用箭头（子→根，虚线） -->
  <line x1="220" y1="180" x2="360" y2="120" stroke="var(--vp-c-text-3)" stroke-width="1.5" stroke-dasharray="4,4" marker-end="url(#arrow)"/>
  <text x="290" y="165" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)" font-style="italic">子持有父引用</text>
  
  <!-- 取消传播示例 -->
  <rect x="120" y="300" width="560" height="70" rx="8" fill="#ef4444" opacity="0.1" stroke="#ef4444" stroke-width="2" stroke-dasharray="5,5"/>
  <text x="400" y="325" text-anchor="middle" font-size="13" font-weight="600" fill="#ef4444">取消传播：根 Job 取消 → 递归取消所有子 Job</text>
  <text x="400" y="345" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">viewModelScope.cancel() → 子 Job 1/2/3 全部取消 → 请求 A/B/C 全部中止</text>
  <text x="400" y="362" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)" font-style="italic">爹死子亡，不留孤儿</text>
</svg>

所以这一章的终极认知：**结构化并发不是 Kotlin 协程的一个功能，是它的世界观。** 它回答的是"并发任务的生命周期该由谁负责"这个根本问题，答案是——由代码的结构负责，而不是由程序员的记性负责。

---

**再往下钻一层：JobSupport 的源码结构。** 打开 `JobSupport`（kotlinx.coroutines 1.10.x），你会看到 Job 树的物理实现：

```kotlin
// JobSupport 的关键字段（人话版）
public abstract class JobSupport : Job {
    private val _parentHandle: ParentHandle?   // 指向父 Job 的句柄
    private val _state: AtomicRef<State>        // 当前状态（含子 Job 列表）

    // 状态是一个密封类，活跃状态持有一个子 Job 列表
    private class Active(val list: NodeList) : State
    // NodeList 是一个链表，存所有子 Job 的 ChildHandle
}
```

**父子关系是怎么建立的？** 当你 `launch` 一个子协程时，`JobSupport.attachChild()` 被调用，它做两件事：往父 Job 的 `NodeList` 里塞一个 `ChildHandle`（父知道有这个子），同时给子 Job 设置 `_parentHandle`（子知道爹是谁）。**双向引用，一棵树就这么长出来了。**

**取消是怎么递归的？** 看 `JobSupport.cancelInternal()` 的主干：

```kotlin
// cancelInternal 的人话版
private fun cancelInternal(cause: Throwable?) {
    // 1. 先把自己标记为取消中（Cancelling）
    val state = makeCancelling(cause)
    // 2. 遍历子 Job 列表，逐个取消（递归）
    state.list.forEach { childHandle ->
        childHandle.job.cancel(cause)   // 子 Job 也调 cancelInternal → 递归
    }
    // 3. 等所有子 Job 都收尾完，自己才进入 Cancelled
}
```

这就是"爹死子亡"的精确实现：**父取消 → 遍历子列表 → 每个子递归取消 → 子的子也取消 → 整棵树自顶向下全部取消。** 没有孤儿，因为每个子都被父的列表拽着。

**`SupervisorJobImpl` 和普通 Job 的唯一差别**，就一行：

```kotlin
// 普通 Job（JobSupport）
override fun childCancelled(cause: Throwable): Boolean {
    // 孩子失败 → 我也取消 → 全家陪葬
    return cancelImpl(cause)
}

// SupervisorJobImpl
override fun childCancelled(cause: Throwable): Boolean {
    // 孩子失败 → 我不认 → 返回 false，不取消
    return false
}
```

**`childCancelled` 是"孩子失败是否上报给我"的开关。** 普通 Job 里它会触发 `cancelImpl`（父取消，连带全家）；SupervisorJob 里它直接返回 `false`（父不取消）。**所谓 Supervisor，就是把这一个方法的返回值从"取消"改成"不认"，其余结构（父子引用、取消下传）一模一样。** 看懂这一行，你就看懂了 SupervisorJob 的全部本质。
:::

::: myth
**"GlobalScope 方便，临时用用没事。"**

这句话的潜台词是："我知道它不规范，但就这一次，场景简单，不会出事。"——这是泄漏最经典的开场白。

拆穿它分两步。第一，**泄漏不分场景大小**。`GlobalScope.launch` 的协程没有任何机制能在"该停的时候"停下来。你以为的"临时用用"，在慢网络、弱网、用户快速退出的真实环境里，就是"任务在没人看的地方继续跑，然后往一个死掉的对象上写数据"。

第二，也是更要命的：**坏习惯会复制粘贴**。你今天在 demo 里"临时用用"，明天这段代码就被同事抄进生产代码，后天它出现在五个页面里。代码里的坏模式从不孤立存在，它会繁殖。`GlobalScope` 的问题不是"这次会不会出事"，是"它打开了一扇永远关不上的门"。

正确的替代方案几乎零成本：在 ViewModel 里用 `viewModelScope`，在 Activity/Fragment 里用 `lifecycleScope`，在需要"跟调用方同寿命"的地方用 `coroutineScope`。**从来就没有一个场景，是 GlobalScope 比这些更合适、又真的安全的。**
:::

::: interview
**开场问法**："什么是结构化并发？"

**追问链**（也是你的自检清单）：

1. 它解决了什么问题？——并发任务的生命周期管理：防止任务泄漏、孤儿任务。
2. 没有它的世界长什么样？——RxJava 的 CompositeDisposable 手动登记，Go 的 WaitGroup 人肉等待，漏一个漏一个。
3. 底层靠什么实现？——Job 树：父子引用，取消时递归下传。
4. coroutineScope 和 supervisorScope 的区别？——前者一个孩子失败全树取消，后者孩子失败不株连。
5. supervisorScope 破坏了什么、保留了什么？——破坏了"失败传播"，但保留了"父子结构"（取消仍然下传、仍然等所有孩子完成）。

**两类回答的分水岭**：背书式回答会背"结构化并发就是协程有父子关系、父取消子也取消"——但说不清它解决什么（第 1 问），更答不出 supervisorScope 的微妙之处（第 5 问：很多人以为 supervisor 就是"不取消"，其实它只是不传播失败，结构和等待语义都还在）。理解式回答的特征：能把结构化并发放进"GC / try-with-resources"那条演进线里讲（这是拉开档次的杀招），并且能精确区分"失败传播"和"取消传播"是两回事。
:::

## 动手跑一下

亲手感受"爹死子亡"：下面这段在 `coroutineScope` 里启动一个长任务，然后 500ms 后取消整个作用域，看长任务是不是被一起带走了。再把 `coroutineScope` 换成 `supervisorScope`，对比行为差异：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    val job = launch {
        try {
            coroutineScope {
                launch {
                    repeat(100) { i ->
                        println("长任务跑到 " + i)
                        delay(100)
                    }
                }
            }
        } catch (e: CancellationException) {
            println("长任务被爹带走了")
            throw e
        }
    }
    delay(500)
    job.cancelAndJoin()
    println("作用域已取消，程序结束")
}</code></pre>
</div>

---

**本章小结**：结构化并发是 Kotlin 协程的灵魂——每个协程都挂在 Job 树上，爹死子亡，不留孤儿。它把"任务生命周期管理"从程序员的记性移交给了代码结构，这是和 GC、try-with-resources 同级别的范式升级。`coroutineScope` 失败株连、`supervisorScope` 失败独立，但父子结构都在。下一章钻进这棵树的内部：协程上下文与 Job 体系，看协程的"环境"到底是怎么组织和传递的。
