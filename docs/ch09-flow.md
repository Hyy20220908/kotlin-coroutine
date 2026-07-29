# 第 9 章 Flow：异步数据流

> **本章回答的问题**：一连串异步产生的值，怎么优雅地处理、变换和汇聚？

Channel 解决了"两个协程点对点传数据"，但真实业务里更常见的是"一串值"：搜索框连续输入的关键词、传感器连续上报的读数、数据库连续返回的记录。Flow 就是为"一串异步产生的值"而生的抽象。它是协程世界里使用频率最高的组件之一，也是面试的高频考点。这一章讲透它最反直觉的特性（冷），以及一个被严重低估的设计（背压免费）。

::: l1
## L1 直觉层：一根自来水管

把 Flow 想象成一根**自来水管**：

- **龙头不开，水不流。** 水管接好了，但只要你不开龙头（不 `collect`），水一滴都不流。这是 Flow 最重要的脾气——**冷流**：它是"懒"的，没人接水，它就什么都不干。
- **`map`/`filter` 是在水管中段加净水器和滤网。** 水流经它们时被加工：净水器改变水质（`map` 变换每个值），滤网挡住不要的东西（`filter` 过滤）。水还是那股水，只是流经时被处理了。
- **`collect` 是开龙头接水。** 你一开龙头，水从源头出发，流经所有净水器滤网，最后流进你的杯子。

这个"龙头不开水不流"的特性，和 Channel 形成鲜明对比：Channel 是"热的"——放件人放件，不管有没有人取；Flow 是"冷的"——没人 collect，源头一个值都不产生。

为什么要理解"冷"？因为它决定了 Flow 的行为：**每次 collect，都是重新开一次龙头、水从头流一遍。** 两个收集者，各开各的龙头，各收各的水，互不干扰。这个特性既是 Flow 的优点（可重复、无副作用），也是新手困惑的来源（"为什么我的网络请求被执行了两次？"——因为你 collect 了两次）。
:::

::: l2
## L2 机制层：冷的本质、flowOn 与背压三件套

**冷的本质：collect 一次，执行一次。** Flow 的定义（`flow { emit(...) }` 加一串操作符）只是一份"配方"，不产生任何值。只有 `collect` 被调用，配方才真正执行——从源头开始，把每个值依次推过所有操作符，送到 collect。看证据：

```kotlin
val myFlow = flow {
    println("开始生产")     // 这行什么时候打印？
    emit(1)
    emit(2)
}
println("Flow 已定义")      // 先打印这个
myFlow.collect { println("收1: $it") }   // 此刻才打印"开始生产"
myFlow.collect { println("收2: $it") }   // 又打印一次"开始生产"！
```

输出里"开始生产"出现**两次**——因为 collect 了两次，配方从头执行了两遍。如果源头是网络请求，就发了两次请求。这就是冷流的代价：**每个收集者都触发一次完整的、独立的生产。**

**`flowOn`：只改上游，不改下游。** 这是 Flow 里最容易用错的操作符。`flowOn(Dispatchers.IO)` 的意思是"让它**上游**的代码在 IO 线程跑"，对**下游**毫无影响：

```kotlin
flow {
    emit(fetchData())       // 上游：受 flowOn 影响，在 IO 线程
}
.map { transform(it) }      // 上游：也受 flowOn 影响
.flowOn(Dispatchers.IO)     // ← 只影响它上面的部分
.collect { show(it) }       // 下游：不受影响，在 collect 的上下文（比如 Main）
```

记法：**flowOn 是"换水源地"，不是"换龙头"。** 它改变水从哪儿来（上游在哪个线程生产），不改变你在哪儿接水（下游 collect 在哪个线程）。想改下游的线程，得在 collect 那一侧想办法。

**背压三件套：上游太快怎么办。** 生产快、消费慢时（比如传感器 1ms 一个数据，UI 100ms 才能刷一帧），三个工具：

- **`buffer()`：加蓄水池。** 给上游一个缓冲，生产出来的先进池子，不等下游。上下游解耦，各跑各的速率。
- **`conflate()`：只留最新。** 下游跟不上就丢中间值，只保留最新的给它。适合"只关心最新状态"（实时行情、进度条）。
- **`collectLatest()`：新的来了，旧的加工作废。** 下游正在处理一个值，新值来了，立刻取消正在进行的处理，转而处理新值。适合"搜索建议"——用户还在打字，上一个关键词的搜索直接作废，搜最新的。
:::

::: l3
## L3 本质层：背压是免费的

这一节是整章认知浓度最高的地方，也是 Flow 相对 RxJava 最本质的设计胜利。

**先看 RxJava 的背压有多痛苦。** RxJava 是 **push（推）模型**：数据源主动把数据"推"给下游，不管下游来不来得及处理。一旦上游推得比下游处理得快，数据就堆积、内存就爆。为了解决这个问题，RxJava 被迫引入了一整套背压机制：`BackpressureStrategy` 枚举（BUFFER / DROP / LATEST / ERROR / MISSING）、`Flowable` vs `Observable` 的区分、`onBackpressureBuffer()` 一堆操作符……几十页文档，专门讲"怎么对付推得太快的上游"。**背压在 RxJava 里是一个需要专门设计和处理的 Feature。**

**Flow 的背压，是免费的——它根本不需要被"处理"。** 为什么？因为 Flow 是 **pull（拉）模型**，而拉的动力来自挂起函数：

`emit` 是一个挂起函数。上游 `emit` 一个值后，会**挂起等待**，直到下游 `collect` 把这个值处理完，才恢复执行、emit 下一个。换句话说——**下游没处理完，上游就挂在那儿，根本没法生产下一个。** 生产速率被消费速率天然地、自动地限制住了。

这就是那句"**Flow 的背压是免费的**"的精确含义：背压不是一个需要额外设计的机制，它是"emit 是挂起函数"这个事实的**自然推论**。挂起函数天生就是"调用方等被调方完成"，所以上游天生就等下游——背压是挂起语义白送的，一行额外代码都不用。

**一句话讲透 RxJava 几十页文档的核心矛盾**：RxJava 的背压问题，根子是它的 push 模型让生产者和消费者脱了节（生产者自顾自地推）；Flow 用挂起函数把生产者和消费者重新拴在一起（生产者挂起等消费者），背压问题在模型层面就不存在了。这不是 Flow 比 RxJava 多了一个功能，是 Flow 选了一个从根上就没有这个问题的模型。

---

**再往下钻一层：SafeCollector 的 emit 挂起实现。** Flow 的"背压免费"不是口号，它的物理实现在 `SafeCollector`（kotlinx.coroutines 1.10.x）：

```kotlin
// SafeCollector 的人话版
class SafeCollector<T>(private val collector: FlowCollector<T>) : FlowCollector<T> {
    override suspend fun emit(value: T) {
        // emit 是 suspend：调下游的 emit，下游没返回我就挂着
        collector.emit(value)   // 下游处理完，这行才返回，我才能 emit 下一个
    }
}
```

**`emit` 是挂起函数，这是背压免费的全部秘密。** 上游 `emit(value)` 时，它调用下游的 `emit(value)`——这是一个挂起调用。下游的 `emit` 里如果是耗时操作（比如写数据库、更新 UI），上游这个 `emit` 就**挂在那儿等**，直到下游处理完返回。**上游生产下一个值的前提，是下游处理完了上一个**——生产速率被消费速率强制对齐，背压是 `emit` 挂起语义的自然推论，一行额外代码都没有。

**`flowOn` 的通道融合（channelFlow）原理。** `flowOn(Dispatchers.IO)` 为什么"只改上游"？因为它在内部把 Flow 拆成了两段：

```kotlin
// flowOn 的人话版
fun <T> Flow<T>.flowOn(context: CoroutineContext): Flow<T> = channelFlow {
    // 上游：在一个新协程（用 context 指定的调度器）里 collect 原始 Flow
    launch(context) {
        this@flowOn.collect { value ->
            send(value)   // 通过 Channel 发给下游
        }
    }
    // 下游：channelFlow 的 block 在调用方的上下文里，从 Channel 收值
    // 所以下游的线程由 collect 的协程决定，不受 flowOn 影响
}
```

`flowOn` 把 Flow 转成了 `channelFlow`：**上游在一个新协程（用你指定的调度器）里跑，通过 Channel 把值发给下游；下游在 collect 的协程里收值。** 上游的线程由 `flowOn` 的参数决定，下游的线程由 `collect` 的协程决定——这就是"flowOn 只改上游不改下游"的物理实现。Channel 在这里是"线程边界"的桥梁。

<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" style="max-width: 100%; height: auto; background: var(--vp-c-bg-soft); border-radius: 8px; padding: 16px;">
  <defs>
    <marker id="arrowhead9" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
      <polygon points="0 0, 10 3, 0 6" fill="var(--vp-c-text-2)" />
    </marker>
  </defs>
  
  <text x="400" y="30" text-anchor="middle" font-size="16" font-weight="600" fill="var(--vp-c-text-1)">flowOn 的线程边界：只改上游</text>
  
  <!-- 上游 -->
  <rect x="80" y="80" width="200" height="120" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="180" y="105" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">上游（生产）</text>
  <text x="180" y="125" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">flow { emit(...) }</text>
  <text x="180" y="145" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">.map { ... }</text>
  <rect x="100" y="165" width="160" height="25" rx="4" fill="#10b981" opacity="0.3"/>
  <text x="180" y="182" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">Dispatchers.IO (flowOn 指定)</text>
  
  <!-- Channel -->
  <rect x="330" y="120" width="140" height="60" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b" stroke-width="2"/>
  <text x="400" y="145" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">Channel</text>
  <text x="400" y="165" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">线程边界的桥梁</text>
  
  <!-- 下游 -->
  <rect x="520" y="80" width="200" height="120" rx="8" fill="#8b5cf6" opacity="0.15" stroke="#8b5cf6" stroke-width="2"/>
  <text x="620" y="105" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">下游（消费）</text>
  <text x="620" y="125" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">.collect { ... }</text>
  <text x="620" y="145" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">更新 UI</text>
  <rect x="540" y="165" width="160" height="25" rx="4" fill="#8b5cf6" opacity="0.3"/>
  <text x="620" y="182" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">Dispatchers.Main (collect 所在)</text>
  
  <!-- 箭头：上游 → Channel -->
  <line x1="280" y1="150" x2="330" y2="150" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead9)"/>
  <text x="305" y="140" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">send()</text>
  
  <!-- 箭头：Channel → 下游 -->
  <line x1="470" y1="150" x2="520" y2="150" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead9)"/>
  <text x="495" y="140" text-anchor="middle" font-size="10" fill="var(--vp-c-text-2)">receive()</text>
  
  <!-- 关键说明 -->
  <rect x="80" y="240" width="640" height="90" rx="8" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1.5"/>
  <text x="400" y="265" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-1)">flowOn(Dispatchers.IO) 的作用范围</text>
  <text x="400" y="285" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">✅ 改变上游：flowOn 之前的代码在 IO 线程执行（生产、map 变换）</text>
  <text x="400" y="305" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">❌ 不改下游：flowOn 之后的 collect 仍在 Main 线程（UI 更新）</text>
  <text x="400" y="322" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)" font-style="italic">Channel 是线程边界：上游 send，下游 receive，两边线程独立</text>
</svg>

**`flatMapMerge` 的并发合并。** `map` 是"一个值变一个值"，`flatMapMerge` 是"一个值变成一个 Flow，并发地合并多个 Flow"：

```kotlin
// flatMapMerge 的人话版
fun <T, R> Flow<T>.flatMapMerge(concurrency: Int = 16, transform: (T) -> Flow<R>): Flow<R> =
    channelFlow {
        val semaphore = Semaphore(concurrency)   // 并发度限制
        this@flatMapMerge.collect { value ->
            semaphore.acquire()                   // 拿到许可才启动新协程
            launch {
                try {
                    transform(value).collect { send(it) }   // 并发地收集子 Flow
                } finally {
                    semaphore.release()
                }
            }
        }
    }
```

每个值被 `transform` 变成一个子 Flow，`flatMapMerge` 为每个子 Flow 启动一个协程**并发**收集（用信号量限制并发度，默认 16），结果通过 Channel 汇到下游。典型场景：并发请求多个接口合并结果（比如搜索页同时查多个源）。**它是"Flow 的并发原语"——把"一个流"展开成"多个并发流"再合并。**
:::

::: myth
**"Flow 就是 Kotlin 版 RxJava。"**

这句话错在把"功能相似"当成了"本质相同"。功能上它们确实都干"异步数据流"的活，但世界观完全不同：

- **RxJava = 回调 + 操作符。** 底层是观察者模式，数据通过回调（onNext）往下推，背压要靠额外的策略硬扛。
- **Flow = 挂起 + 操作符。** 底层是挂起函数，数据通过挂起/恢复往下拉，背压是挂起的自然推论。

这个"回调 vs 挂起"的差别，是分水岭。它决定了：RxJava 的链式调用是"注册一堆回调等数据来推"，Flow 的链式调用是"定义一份配方等 collect 来拉"；RxJava 要专门设计背压策略，Flow 背压免费；RxJava 的错误处理靠 onError 回调，Flow 直接用 try-catch 和 catch 操作符（因为它本质是顺序的挂起代码）。

把 Flow 当"Kotlin 版 RxJava"的人，会带着 push 模型的旧脑子来用 Flow，然后在"为什么 collect 两次就请求两次""为什么背压不用管"这些问题上反复困惑。**Flow 不是 RxJava 的移植，是用挂起函数对"异步数据流"这个问题的重新回答。**
:::

::: interview
**开场问法**："冷流和热流有什么区别？"

**追问链**（也是你的自检清单）：

1. 为什么冷流天然没有背压问题？——emit 是挂起函数，下游没处理完上游就挂着，生产速率被消费速率自动限制。
2. flowOn 为什么只影响上游？——它改变的是"上游代码在哪个调度器执行"，下游 collect 的上下文由 collect 所在协程决定。
3. 同一个 Flow 两次 collect 会发生什么？——配方从头执行两次，两个收集者各收各的；源头是网络请求就发两次。
4. 怎么把冷流变热？——stateIn / sharedIn 转成 StateFlow / SharedFlow（下一章）。
5. buffer 和 conflate 的区别？——buffer 加缓冲不丢数据（解耦速率），conflate 丢中间值只留最新。

**两类回答的分水岭**：背书式回答会背"冷流有收集者才发射，热流不管有没有都发射"——但第 1 问（背压为什么免费）是照妖镜，这是理解 Flow 设计精髓的试金石，靠背的人答不出"emit 是挂起函数"这层。理解式回答的特征：能把冷流的"懒"和背压的"免费"都归结到挂起函数这个根上，能讲清 flowOn 的"只改上游"，还知道冷流转热流的出口（stateIn/sharedIn）。能把 Flow 和 RxJava 的 push/pull 模型差异讲透的，直接封顶。
:::

## 动手跑一下

亲手验证"冷流 collect 两次就执行两次"：下面这段定义一个 Flow 然后 collect 两次，观察"开始生产"打印了几次。再试试在 collect 前加 `.flowOn(Dispatchers.Default)`，看生产所在的线程怎么变：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
fun main() = runBlocking {
    val myFlow = flow {
        println("开始生产 @ " + Thread.currentThread().name)
        emit(1)
        delay(100)
        emit(2)
    }
    println("Flow 已定义，还没人 collect")
    myFlow.collect { println("收集者A 收到 " + it) }
    myFlow.collect { println("收集者B 收到 " + it) }
}</code></pre>
</div>

---

**本章小结**：Flow 是冷的——不 collect 不生产，collect 一次执行一次。flowOn 只改上游不改下游。背压三件套 buffer/conflate/collectLatest 应对上游过快。最深的一层：Flow 的背压是免费的，因为 emit 是挂起函数，下游没处理完上游就挂着——这是 pull 模型对 RxJava push 模型的根本性胜利。下一章看 Flow 的"热"兄弟：StateFlow 与 SharedFlow，以及它们在 Android UI 状态管理里的主战场。
