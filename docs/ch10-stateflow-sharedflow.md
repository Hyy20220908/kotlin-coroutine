# 第 10 章 StateFlow 与 SharedFlow：热流与 UI 状态

> **本章回答的问题**：UI 状态这种"永远有当前值、随时有人来看"的数据，该用什么装？

第 9 章的 Flow 是冷的——没人 collect 就不生产。但 UI 状态不是这样：页面的登录状态、购物车数量、当前用户，是"永远存在一个当前值、任何时候来看都有"的东西。冷流装不了它，于是有了热流。这一章讲 StateFlow 和 SharedFlow——Android 现代架构里 UI 状态管理的事实标准，也是 Android 读者天天要打交道的组件。

::: l1
## L1 直觉层：公告栏 vs 大喇叭

**StateFlow 是公告栏。** 上面永远贴着一张最新的公告。任何时候你走过来看，都能看到当前的内容；新公告贴出来，旧的就撕掉。它有两个铁脾气：

- **永远有值**：公告栏从不会空着（创建时必须给初始值）。
- **只留最新**：你只关心现在贴着什么，不关心昨天贴过什么。

**SharedFlow 是大喇叭。** 它对着在场的人喊话。你站在广场上，就听得见；你迟到了，之前喊的话你就听不到——除非喇叭开了"回放"（`replay`），把最近喊过的几句重播给你听。

**怎么选？** 一句话：**状态用公告栏（StateFlow），事件用大喇叭（SharedFlow）。**

- "当前登录用户是谁""购物车有几件"——这是**状态**，永远有当前值，用 StateFlow。
- "跳转到详情页""弹一个 Toast""提交成功"——这是**事件**，发生一次就过去，迟到的人不该再收到，用 SharedFlow。

把事件塞进 StateFlow 会出事：Toast 是事件，但 StateFlow 永远留着最新值——你旋转屏幕（Activity 重建重新订阅），那条"提交成功"的 Toast 又弹一遍。把状态塞进 SharedFlow 也会出事：新打开的页面收不到"当前登录用户"（没有 replay），显示一片空白。**状态和事件，是两种数据，别用错容器。**
:::

::: l2
## L2 机制层：stateIn、repeatOnLifecycle 与 SharedFlow 三参数

**`stateIn`：把冷流烤热。** 你手里常常是一个冷流（比如从数据库读的 Flow），要变成 StateFlow 给 UI 用，靠 `stateIn`：

```kotlin
val uiState: StateFlow<UiState> = repository.getData()
    .map { UiState.Success(it) }
    .stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000),
        initialValue = UiState.Loading
    )
```

三个参数，每个都有讲究：

- **`scope`**：在哪个作用域里"烤"。冷流变热需要有个协程一直在 collect 它，这个协程活在 viewModelScope 里，ViewModel 销毁它就停。
- **`started`**：什么时候开始、什么时候停止"烤"。`WhileSubscribed(5000)` 的意思是：**有订阅者才开始生产，最后一个订阅者消失后再等 5 秒才停。** 为什么是 5 秒？为了扛住配置变更——旋转屏幕时旧 Activity 销毁、新 Activity 建立，中间有个空窗期，5 秒的宽限让上游不用在转屏时重启一遍（重启一次网络请求很贵）。
- **`initialValue`**：还没生产出第一个值时，公告栏上先贴什么（通常是 Loading）。

**`repeatOnLifecycle`：UI 收集的正确姿势。** 在 Activity/Fragment 里收集 StateFlow，**不能**直接 `lifecycleScope.launch { flow.collect{} }`——那样页面退到后台还在收，白耗电还可能把状态写崩。正确姿势是 `repeatOnLifecycle(STARTED)`：页面可见（STARTED）时才启动收集，不可见时自动取消，再次可见时重新收集：

```kotlin
lifecycleScope.launch {
    repeatOnLifecycle(Lifecycle.State.STARTED) {
        viewModel.uiState.collect { state -> render(state) }
    }
}
```

**SharedFlow 的三参数。** 创建 SharedFlow 时三个旋钮：

```kotlin
val events = MutableSharedFlow<Event>(
    replay = 1,                              // 回放：新订阅者能收到最近 1 条
    extraBufferCapacity = 0,                 // 额外缓冲：满了之后还能再塞几个
    onBufferOverflow = BufferOverflow.SUSPEND // 缓冲满了怎么办：挂起 / 丢最旧 / 丢最新
)
```

`replay` 是最常用的——事件总线通常设 `replay = 0`（迟到的收不到，符合事件语义）；但如果你希望"新页面打开能拿到最近一次的状态快照"，就设 `replay = 1`。

**`distinctUntilChanged`：StateFlow 的默认去重，以及什么时候该关掉。** StateFlow 有个隐藏行为：**连续相同的值不会重复发射**。你 `state.value = "A"` 两次，订阅者只收到一次"A"——因为 StateFlow 内部用 `equals` 去重。这通常是你想要的（UI 不用刷新相同的数据），但有两种情况你要小心：

1. **data class 的坑**：如果你的状态是 `data class UiState(val items: List<String>)`，你 `copy(items = newList)` 但 `newList` 内容和旧的一样，`equals` 返回 true，StateFlow 不发射——UI 不更新。这通常是对的，但如果你"就是想强制刷新"（比如下拉刷新后即使数据没变也要收起刷新动画），就得换个策略（加个 `timestamp` 字段，或用 SharedFlow）。
2. **手动关掉去重**：极少数场景你需要"相同值也发射"（比如统计"用户点了多少次按钮"，每次点击都是相同事件但要计数），这时用 `stateFlow.distinctUntilChanged { old, new -> false }`（永远不相等，所以每次都发）——但 99% 的场景你不该这么做。

**SharedFlow 丢事件的三种场景与解法。** SharedFlow 默认 `replay=0, extraBufferCapacity=0, onBufferOverflow=SUSPEND`，这个组合在三种场景下会丢事件：

1. **没有订阅者时**：`emit` 直接返回（不挂起），事件被丢弃。解法：`replay=1`（新订阅者能收到最近一条）。
2. **订阅者挂起中**：订阅者正在处理上一个事件（`collect` 里 `delay` 或耗时操作），新事件来了，缓冲满（默认 0），`emit` 挂起——但如果此时订阅者取消了（比如页面销毁），挂起的 `emit` 被唤醒，事件丢失。解法：`extraBufferCapacity=1`（给个缓冲）。
3. **缓冲满且策略是 SUSPEND**：`emit` 挂起等缓冲空位，但如果生产者等不及（比如定时任务），事件就丢了。解法：换 `onBufferOverflow = BufferOverflow.DROP_OLDEST`（丢最旧的，腾位置给新的）或 `DROP_LATEST`（丢最新的）。

**`shareIn` vs `stateIn`：什么时候用 SharedFlow 而不是 StateFlow？** `stateIn` 把冷流转成 StateFlow（有初始值、只留最新），`shareIn` 把冷流转成 SharedFlow（可配 replay、无初始值）。选择标准：

- **UI 状态**（永远有当前值、只关心最新）→ `stateIn`（StateFlow）。
- **一次性事件**（Toast、导航、埋点）→ 直接用 `MutableSharedFlow`（不用 shareIn，因为事件不是从冷流来的）。
- **数据流但不需要初始值**（比如"最近 10 条日志"）→ `shareIn`（SharedFlow 配 replay）。

一句话：**`stateIn` 是"状态"的出口，`shareIn` 是"数据流"的出口，事件直接用 `MutableSharedFlow`。** 别把事件也塞进 `shareIn`——事件不是"流"，是"发生一次就过去"的东西。
:::

::: l3
## L3 本质层：StateFlow 取代 LiveData 的真正原因

很多人知道"StateFlow 在取代 LiveData"，但说不清为什么。答案不是"StateFlow 更新"，是**两者对"生命周期"的设计哲学根本不同**。

**LiveData 是"生命周期耦合"的补丁。** LiveData 的核心卖点是"感知生命周期"——页面销毁自动取消观察，不会泄漏。听起来很美，但代价是：LiveData 把"何时停止观察"这件事**硬编码进了组件本身**，它只能跟 Android 的 LifecycleOwner 绑死。后果有两个：一是 LiveData 没法用在纯 Kotlin 层（Repository、UseCase 这些不该碰 Android 的地方），二是它的生命周期感知是"黑盒"，你控制不了它的行为（比如它只在 STARTED 才发新值，但旧值会保留，转屏时可能重发）。

**StateFlow 是"生命周期无关"的正确抽象。** StateFlow 本身**完全不关心生命周期**——它就是一个"永远有当前值的热流"，干干净净，可以在任何 Kotlin 层使用。那生命周期怎么办？**把"何时停止观察"的决定权，交还给订阅方。** 你想在页面可见时观察，就用 `repeatOnLifecycle(STARTED)`；你想在 ViewModel 里一直观察，就直接 collect；你想在纯 Kotlin 层用，它不拦你。

这就是那句"**StateFlow 把何时停止观察的决定权还给订阅方**"的含义。LiveData 是"我帮你决定"（耦合但省心，且只能在 UI 层），StateFlow 是"你自己决定"（解耦且通用，但你要懂 repeatOnLifecycle）。**这是从"专用补丁"到"通用抽象"的进化**——StateFlow 不是 LiveData 的替代品，是把 LiveData 那个"生命周期感知"的特例，还原成了"热流 + 订阅方自己管生命周期"的通用解法。

**热流的底层：订阅者注册表 + 广播。** StateFlow/SharedFlow 内部维护一个订阅者列表，新值来了就遍历列表，把值广播给每个订阅者（恢复它们挂起的 collect）。StateFlow 额外存一个"当前值"字段，新订阅者一来先把当前值发给它——这就是"公告栏永远有值"的实现。SharedFlow 的 replay 就是存最近 N 个值的环形缓冲，新订阅者先把缓冲里的回放一遍。

**`onBufferOverflow` 三种策略的源码级区别。** 当 SharedFlow 的缓冲（replay + extraBufferCapacity）满了，新值来了怎么办？三种策略的行为分野：

```kotlin
// 缓冲满时的三种策略（人话版）
when (onBufferOverflow) {
    SUSPEND -> {
        // 挂起 emit：等缓冲有空位（有订阅者取走旧值）才继续
        // 行为：生产者被消费者限速，不丢数据，但可能拖慢生产者
        emitSuspending(value)
    }
    DROP_OLDEST -> {
        // 丢最旧的：把缓冲里最早的值扔掉，腾位置给新值
        // 行为：永远保留最新的 N 个，旧数据被覆盖，生产者不挂起
        buffer.removeOldest()
        buffer.add(value)
    }
    DROP_LATEST -> {
        // 丢最新的：新值直接扔掉，缓冲保持原样
        // 行为：旧数据不动，新数据被丢弃，生产者不挂起
        // （很少用，通常你更想丢旧的而不是新的）
    }
}
```

**怎么选？** 一句话：**要可靠就 SUSPEND（不丢但可能慢），要最新就 DROP_OLDEST（丢旧保新），DROP_LATEST 基本别用。** 事件总线通常用 `replay=1 + DROP_OLDEST`——新订阅者能收到最近一条，缓冲满了丢最旧的，既不丢最新的，也不拖慢生产者。
:::

::: myth
**"lifecycleScope.launch { flow.collect() } 收集页面数据没毛病。"**

这个写法在新手代码里出现频率极高，看起来也确实"能跑"——数据能收到、UI 能更新。毛病藏在生命周期里。

`lifecycleScope.launch` 启动的协程，只在**页面销毁（onDestroy）**时才取消。这意味着：用户按了 Home 键、页面退到后台（onStop），协程**还在 collect**。后果有三：

1. **白耗电**：页面都不可见了，还在接收数据、还在触发 UI 更新逻辑（虽然 UI 不渲染，但代码在跑）。
2. **白耗流量/资源**：如果上游是网络或数据库监听，后台期间一直在拉数据。
3. **可能把状态写崩**：某些 UI 更新在后台执行，恢复前台时状态对不上。

`repeatOnLifecycle(STARTED)` 就是为此而生：它把收集的生命周期收窄到"页面可见"（STARTED 到 onStop），退后台自动取消、回前台自动重启。**`lifecycleScope.launch + collect` 管的是"页面死活"，`repeatOnLifecycle` 管的是"页面可见性"**——收集 UI 数据，该管的是后者。

一句话：在 UI 层收集 Flow，默认就该用 `repeatOnLifecycle(STARTED)`，直接 `lifecycleScope.launch { collect }` 是需要特殊理由的例外，不是"没毛病"的常态。

**"SharedFlow 做事件总线，emit 了就一定能收到。"**

这个误区在事件总线场景里坑了无数人。你以为 `events.emit(ToastEvent("成功"))` 发出去，订阅者就能收到——但默认配置下（`replay=0, extraBufferCapacity=0, onBufferOverflow=SUSPEND`），**没有订阅者时 emit 直接返回，事件被丢弃**。

经典翻车现场：你在 ViewModel 里 `emit` 一个 Toast 事件，但此时页面还没 `collect`（比如 Fragment 还没 onViewCreated），或者页面在后台（`repeatOnLifecycle` 暂停了收集）——事件就丢了，用户永远看不到那个 Toast。

解法看场景：

- **事件必须送达**（比如"支付成功"）：`replay=1`，新订阅者能收到最近一条。
- **事件可以丢**（比如"下拉刷新动画"）：保持 `replay=0`，丢了就丢了。
- **生产者不能挂起**（比如定时任务）：`extraBufferCapacity=1 + onBufferOverflow=DROP_OLDEST`，缓冲满了丢最旧的。

一句话：**SharedFlow 的默认配置是"没有订阅者就丢"，不是"emit 了就一定有人收"。** 做事件总线，先想清楚"这个事件丢了会怎样"，再配参数。
:::

::: interview
**开场问法**："StateFlow 和 LiveData 有什么区别？"

**追问链**（也是你的自检清单）：

1. repeatOnLifecycle 解决什么问题？——页面退后台还继续收集的问题：白耗电、白耗资源、可能写崩状态。
2. 为什么 WhileSubscribed 默认 5000？——扛住配置变更（转屏）的空窗期，避免转屏时上游重启。
3. SharedFlow 做事件总线为什么会丢事件？——默认 replay=0 且无缓冲时，没有订阅者或订阅者挂起中，事件被丢弃；要可靠事件需调 replay/buffer。
4. StateFlow 为什么必须有初始值？——它是"永远有当前值"的抽象，公告栏不能空着。
5. StateFlow 和 SharedFlow 怎么选？——状态用 StateFlow（有当前值、只留最新），事件用 SharedFlow（一次性、可配 replay）。
6. StateFlow 连续赋相同的值会怎样？——不重复发射（内部 equals 去重）；要强制发射得改状态或用 SharedFlow。
7. onBufferOverflow 三种策略的区别？——SUSPEND 挂起等空位（不丢但可能慢）、DROP_OLDEST 丢最旧（保最新）、DROP_LATEST 丢最新（基本别用）。

**两类回答的分水岭**：背书式回答会说"StateFlow 是协程版的 LiveData、功能类似"——但第 2 问（5000 的来历）和第 3 问（SharedFlow 丢事件）是实战照妖镜，没在生产里踩过的人答不上。理解式回答的特征：能讲清 StateFlow 是"生命周期无关的通用抽象"而 LiveData 是"生命周期耦合的补丁"这个设计哲学差异，能解释 WhileSubscribed(5000) 是为了扛转屏，并且明确"状态用 StateFlow、事件用 SharedFlow"的选择标准。能聊到"决定权还给订阅方"这一层的，说明真懂了抽象设计的取舍。
:::

## 动手跑一下

亲手感受 StateFlow 的"公告栏"特性：下面这段先设几个值，再启动一个"迟到的"收集者，观察它是不是一上来就收到了最新值（公告栏永远有值）。把 `MutableStateFlow` 换成 `MutableSharedFlow()`（replay=0），对比迟到的收集者还能不能收到值：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
fun main() = runBlocking {
    val state = MutableStateFlow("初始公告")
    launch {
        state.collect { println("常驻读者看到: " + it) }
    }
    delay(100)
    state.value = "公告 v1"
    delay(100)
    state.value = "公告 v2"
    delay(100)
    // 迟到的读者：一上来就能看到当前公告
    println("迟到读者第一次看到: " + state.value)
    delay(100)
}</code></pre>
</div>

---

**本章小结**：状态用 StateFlow（公告栏，永远有当前值、只留最新），事件用 SharedFlow（大喇叭，一次性、可配 replay）。冷流用 stateIn 烤热，WhileSubscribed(5000) 的 5 秒是为了扛转屏。UI 收集要用 repeatOnLifecycle(STARTED)，别直接 lifecycleScope.launch。最深的一层：StateFlow 取代 LiveData，是因为它把"何时停止观察"的决定权从组件手里还给了订阅方——从专用补丁到通用抽象。下一章换个硬核话题：多个协程改同一份数据，会出什么事？并发安全。
