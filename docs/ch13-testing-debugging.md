# 第 13 章 测试、调试与性能

> **本章回答的问题**：异步代码怎么测、怎么查、怎么才算"没问题"？

会写协程只是上半场，能测、能调、能定位问题才是下半场，而且是更难的那半场。异步代码的测试是出了名的难——`delay` 真等吗？并发时序怎么控制？协程的堆栈为什么看不懂？这一章给你一套趁手的工具：用虚拟时间让测试瞬间跑完，用调试探针让协程堆栈现形。

::: l1
## L1 直觉层：给异步代码拍 X 光

异步代码难测难调，难在它"看不见、摸不着、还慢"。这一章的工具就是两件医疗器械：

**虚拟时间 = 时间加速器。** 你的代码里有个 `delay(5000)`，测试时难道真等 5 秒？一百个这样的测试，跑一遍要几分钟。虚拟时间的做法是：把"时间"换成一个可以手动拨的表——`delay(5000)` 不再真等，而是在这个假表上登记一个"5 秒后叫醒我"，然后你手动把表往前拨 5 秒，它立刻触发。**5 秒的等待，测试里一毫秒就过完。**

**DebugProbes = X 光机。** 普通线程的堆栈好查，因为线程是连续的执行流。但协程挂起后，执行就"断"了——它在哪挂的、挂之前在干嘛，普通堆栈里根本看不到。DebugProbes 就是给协程拍 X 光：把每个协程的创建点、当前状态、挂起点全部照出来，让"断掉的"执行流重新现形。

一句话：**这一章的工具，一个管"时间"（让等待瞬间过完），一个管"空间"（让协程的行踪现形）。**
:::

::: l2
## L2 机制层：runTest、两种 TestDispatcher 与调试工具

**`runTest`：协程测试的标准入口。** 它是专门为测试设计的构建器，内部用虚拟时间——里面的 `delay` 不真等，时间由测试控制：

```kotlin
@Test
fun `延迟后更新状态`() = runTest {
    val viewModel = MyViewModel()
    viewModel.load()              // 内部有 delay(5000)
    advanceTimeBy(5000)           // 把虚拟时间往前拨 5 秒
    assertEquals(UiState.Success, viewModel.state.value)
}
```

注意：在 `runTest` 里，`delay` 会自动跳过（虚拟时间自动推进到下一个定时任务），所以你甚至常常不用手动 `advanceTimeBy`——但当你想精确控制"时间走到哪"时，就得靠它。

**两种 TestDispatcher 的选择**（这是面试和实战都常考的点）：

- **`StandardTestDispatcher`（默认）：手动推进。** 协程不会自动执行，要靠 `advanceUntilIdle()`（跑到空闲）、`runCurrent()`（跑当前时刻的任务）、`advanceTimeBy(n)`（拨时间）来驱动。**适合需要精确控制执行顺序和时序的测试**——比如"先 A 后 B"的断言。
- **`UnconfinedTestDispatcher`：立即执行。** 协程一启动就 eagerly 执行到第一个挂起点，不用手动推进。**适合"我不关心时序，只想让代码赶紧跑完看结果"的简单测试。**

一句话选择：**要控制时序用 Standard，图省事用 Unconfined。**

**`advanceTimeBy` vs `runCurrent`**：`advanceTimeBy(5000)` 把时钟拨到 5 秒后，但**只触发"到点的定时任务"，不执行这些任务新产生的、定在"当前时刻"的任务**——要再调 `runCurrent()` 把它们也跑掉。这是新手最常踩的坑：拨了时间发现协程没跑完，就是少了 `runCurrent()`。

**调试三件套：**

1. **`CoroutineName`**：给协程起名，日志和堆栈里就能认出它是谁。`launch(CoroutineName("拉取用户"))`——出问题时一眼定位。
2. **DebugProbes**：`DebugProbes.install()` 后，`DebugProbes.dumpCoroutines()` 打印所有协程的状态、挂起点、创建堆栈。线上排查"协程泄漏""协程卡死"的核武器。
3. **协程堆栈怎么读**：协程的堆栈和普通线程堆栈不同——它显示的是"恢复点"链，从下往上读，找到你业务代码的帧，那就是协程当前挂起的位置。
:::

::: l3
## L3 本质层：虚拟时间为什么能成立

虚拟时间听起来像黑科技，但原理朴素，而且它成立的根子，正是第 6 章讲的东西。

**`delay` 的本质是什么？** 第 6 章说过，调度器是对线程池和消息队列的封装。`delay(5000)` 的底层，就是往调度器的"定时任务队列"里登记一个"5 秒后恢复这个协程"的任务，然后挂起协程。**关键在于：`delay` 不直接操作系统的时钟，它操作的是调度器的定时队列。**

**TestDispatcher 做的事，就是把这个"定时队列"换成一个虚拟的。** 在 `runTest` 里，调度器被替换成 TestDispatcher，它维护一个虚拟时钟和一个任务队列。`delay(5000)` 登记的任务，不进真实时钟，进这个虚拟队列，标记"虚拟时刻 5000 时触发"。`advanceTimeBy(5000)` 就是把虚拟时钟从 0 拨到 5000，然后触发所有"到点"的任务。**整个过程没有真的等待，只是拨了一个计数器。**

**这件事能成立，恰恰因为协程把"调度"抽象了出来。** 如果 `delay` 直接调 `Thread.sleep`（绑死系统时钟），虚拟时间就无能为力——你没法让 `Thread.sleep` 加速。但协程的 `delay` 是"挂起 + 调度器定时恢复"，调度器是个可替换的抽象层，于是时间就成了可以替换、可以拨动的东西。**这是"调度抽象"的又一次胜利**：第 6 章它让协程能在不同线程池间切换，这一章它让时间能被测试随意拨弄。

所以虚拟时间不是一个孤立的测试技巧，它是协程"把一切交给调度器"这个架构决策的红利。理解了这一层，你就明白为什么协程的测试比回调、比裸线程都好测——因为异步的"时机"被收编进了可控制的调度器里。
:::

::: myth
**"测试里用 runBlocking 也一样。"**

这个写法的逻辑是："runBlocking 也能跑协程，测试里用它不就行了？"——不行，而且差得远。

`runBlocking` 和 `runTest` 都能"启动一个协程并等它完"，但对测试来说，差别是致命的：

1. **`runBlocking` 里 `delay` 真等。** 你的代码 `delay(5000)`，runBlocking 就真堵 5 秒。一百个测试，每个等几秒，测试套件跑几分钟——CI 直接超时。`runTest` 用虚拟时间，5 秒一毫秒过完。
2. **`runBlocking` 的并发时序不可控。** 多个协程并发，谁先谁后靠真实线程调度，每次跑顺序都可能不同——测试时而过时而不（flaky）。`runTest` 配 StandardTestDispatcher，执行顺序由你手动推进，完全确定、可复现。

所以"runBlocking 也一样"是错的：**它能跑通简单的、无 delay 的、无并发时序的测试，但一旦涉及时间和并发，它就既慢又不可控。** 测试协程，`runTest` 是唯一正确的选择——它不是"更好用的 runBlocking"，是为测试专门设计的、带虚拟时间和时序控制的工具。
:::

::: interview
**开场问法**："协程怎么写单元测试？"

**追问链**（也是你的自检清单）：

1. delay 在测试里怎么办？——用 runTest 的虚拟时间，delay 不真等；要精确控制就 advanceTimeBy / advanceUntilIdle。
2. runTest 和 runBlocking 的区别？——runTest 虚拟时间 + 时序可控；runBlocking 真等 delay + 并发时序不可控，测试会慢且 flaky。
3. StandardTestDispatcher 和 UnconfinedTestDispatcher 怎么选？——要控制时序用 Standard（手动推进），图省事用 Unconfined（立即执行）。
4. advanceTimeBy 之后为什么还要 runCurrent？——advanceTimeBy 只触发到点的定时任务，不执行这些任务新产生的当前任务，要 runCurrent 补跑。
5. Turbine 是干嘛的？——测 Flow 的第三方库，把 Flow 的值收集起来逐个断言（awaitItem()），比手动 collect 到 list 更优雅。

**两类回答的分水岭**：背书式回答会说"用 runBlocking 包起来测"——这本身就暴露了没真测过协程（第 2 问直接翻车）。理解式回答的特征：能讲清虚拟时间的原理（delay 走调度器定时队列，TestDispatcher 换成虚拟时钟），能区分两种 TestDispatcher 的适用场景，还知道 advanceTimeBy 后要 runCurrent 这个坑。能聊到 Turbine 的，说明真在项目里测过 Flow。
:::

## 动手跑一下

亲手感受虚拟时间的威力：下面这段对比 `runBlocking`（真等）和 `runTest`（虚拟时间）跑同一个 `delay(5000)` 的速度差异。注意看两个打印之间，哪个是"瞬间"完成的：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import kotlin.time.measureTime
fun main() {
    val t1 = measureTime {
        runBlocking { delay(5000) }   // 真等 5 秒
    }
    println("runBlocking 耗时: " + t1)
    val t2 = measureTime {
        runTest { delay(5000) }       // 虚拟时间，瞬间
    }
    println("runTest 耗时: " + t2)
}</code></pre>
</div>

---

**本章小结**：测协程用 runTest——虚拟时间让 delay 瞬间过完，TestDispatcher 让时序可控（Standard 手动推进 / Unconfined 立即执行）。调试用 CoroutineName 命名 + DebugProbes 拍 X 光。最深的一层：虚拟时间能成立，是因为 delay 走调度器定时队列而非系统时钟——调度抽象的红利。下一章是收尾：那些用得少但拉开差距的高级专题。
