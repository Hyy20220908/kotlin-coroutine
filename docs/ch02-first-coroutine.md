# 第 2 章 第一个协程：正确的心智模型

> **本章回答的问题**：协程到底是什么？（不是线程，那是什么？）

第 1 章说了协程解决什么问题，这一章回答它是什么。绝大多数人对协程的第一印象就是错的——"一种轻量线程"。这个错误印象会像地基裂缝一样，让你后面每一章的理解都歪一点。所以这章的任务只有一个：在你写下第一行协程代码之前，把正确的心智模型先装进脑子。

::: l1
## L1 直觉层：任务单、派单员、存档点

把协程世界想象成一个外卖站，三样东西：

**任务单**——一张写着"干什么"的单子。你写的 `launch { ... }` 大括号里那段代码，就是任务单的内容。注意，单子本身不会动，它只是一份"待办"。

**派单员**——站里的调度员，手里管着几个骑手（线程）。任务单来了，派单员决定让哪个骑手去送。骑手送完一单回来，派单员再派下一单。骑手数量是固定的几个，单子可以有几万张——单子排队，骑手复用。

**存档点**——单子上可以印几个"此处可暂停"的标记。骑手送到一半，遇到存档点（比如等商家出餐），可以把单子往架子上一放，记下"送到哪了"，先去送别的单；出餐铃响了，回来拿起单子接着送。

这三样东西合起来，就是协程的全部：**协程 = 一张自带存档点的任务单。** 它不是骑手（线程），它是被骑手执行的单子。骑手就那么几个，单子可以成千上万——这就是"一个线程跑成千上万个协程"的准确含义。

所以"协程是什么"的正确答案不是"轻量线程"，而是：**一段可以被挂起、被调度、被取消的代码，加上它的执行状态。** 线程是执行它的工具，调度器是分配它的机制，协程本身是那张单子。
:::

::: l2
## L2 机制层：三个构建器，三种点火方式

"造一张任务单"的入口叫**协程构建器**，常用的就三个。它们的区别不在语法，在"点火之后你管不管、要不要结果"。

**`launch`：点火不管。** 发射一个协程，不返回结果，返回一个 `Job` 句柄。适合"发射后不管"的任务：打点上报、写日志、发一个不需要等结果的请求。

```kotlin
val job: Job = scope.launch {
    uploadLogs()   // 挂起函数，发射后不管结果
}
// job 是句柄：可以 job.cancel() 取消它，job.join() 等它结束
```

**`async`：要结果的点火。** 发射一个协程，返回 `Deferred<T>`——一个"未来会有结果"的凭证。用 `await()` 取结果（`await` 是挂起函数，取不到就挂起等）。适合需要并发拿多个结果再合并的场景：

```kotlin
scope.launch {
    val user = async { api.getUser() }      // 并发任务 1
    val feed = async { api.getFeed() }      // 并发任务 2
    show(user.await(), feed.await())        // 两个都好了再合并
}
```

⚠️ `async` 有个反直觉的坑：它体内的异常**不会立刻抛出**，而是被存进 `Deferred`，直到你调 `await()` 才抛。忘了 `await`，异常就石沉大海。这是它和 `launch` 最要命的差别（`launch` 的异常会立刻往上传）。

**`runBlocking`：堵门等结果。** 它是三个里的异类——前两个是"挂起式"的（不阻塞线程），`runBlocking` 是**阻塞式**的：它启动一个协程，然后**把当前线程堵死**，直到协程跑完才放行。

```kotlin
fun main() {
    println("门前")
    runBlocking {        // 把 main 线程堵在这儿
        delay(1000)
        println("门里")
    }
    println("门后")      // 1 秒后才执行
}
```

它存在的唯一意义是**当桥**：把"普通阻塞世界"和"协程挂起世界"接起来。所以它只该出现在两个地方——`main` 函数和单元测试。**在 Android 主线程里调 `runBlocking`，等于亲手制造 ANR**：主线程被它堵死，界面冻结。

一张表收拢三个构建器：

| 构建器 | 返回值 | 阻塞线程？ | 异常何时抛 | 用途 |
|---|---|---|---|---|
| `launch` | `Job` | 否 | 立即向上传 | 发射后不管 |
| `async` | `Deferred<T>` | 否 | `await()` 时 | 并发取结果 |
| `runBlocking` | `T` | **是** | 立即 | 桥接阻塞与挂起世界 |

**`Job` / `Deferred` 是"管任务"的句柄。** 单子发出去了，你手里留的存根就是 Job：想取消（`cancel`）、想等它完（`join`）、想查状态（`isActive`），都靠它。`Deferred` 是带结果的 Job（继承关系），多一个 `await`。
:::

::: l3
## L3 本质层：协程的三要素与 launch 源码主线

把"任务单"这个类比拆成代码里的真实零件，协程由三要素构成：

1. **`Continuation`（续体）**——执行状态。"执行到哪了、局部变量是什么、接下来干嘛"，全在它里面。第 3 章会看到，它就是编译器 CPS 变换的产物，是"存档"的物理实体。
2. **`CoroutineDispatcher`（调度器）**——执行位置。决定这张单子交给哪个线程/线程池跑。第 6 章专讲。
3. **`Job`（作业）**——生命周期。这张单子是排队中、执行中、已完成还是已取消，以及它和别的单子的父子关系。第 5 章专讲。

这三样打包在一起，装进一个叫 `CoroutineContext`（协程上下文）的容器里，就是一个协程的全部家当。**一个协程对象，本质上就是一个 CoroutineContext + 一段待执行的代码。**

**走一遍 `launch` 的源码主线**（kotlinx.coroutines 1.10.x，只看主干，略去细节）。你调 `scope.launch { block }` 时，依次发生：

```kotlin
// 1. 算出新协程的上下文：父 scope 的上下文 + 新 Job（父子关系在这建立）
val newContext = scope.coroutineContext.newCoroutineContext(...)

// 2. 造协程对象：一个同时实现了 Continuation 和 Job 的对象
//    （默认情况下是 StandaloneCoroutine）
val coroutine = StandaloneCoroutine(newContext, active = true)

// 3. 启动：把 block（你的代码块）和这个协程对象关联，开始执行
coroutine.start(CoroutineStart.DEFAULT, coroutine, block)
```

`start` 内部调度的关键一步：`block.startCoroutineCancellable(coroutine)`——它把你的代码块和续体接上，然后**交给调度器去 dispatch**。调度器把这个"可执行单元"扔进对应线程池的任务队列，某个空闲线程取出来，开始跑你的代码。

**注意第 2 步那句注释**：协程对象同时是 Continuation 和 Job。这不是巧合，是设计——它既是"执行状态"（所以能被挂起恢复），又是"生命周期"（所以能被取消管理）。三要素在这个对象身上合体。

**所以"launch 启动了一个协程"的准确翻译是**：launch 造了一个"Continuation + Job"的合体对象，把你的代码块挂上去，然后把这个对象交给调度器排队。从头到尾，**没有一个新线程被创建**——线程是调度器池子里现成的，协程只是被扔进去排队的一张单子。
:::

::: myth
**"launch 启动了一个线程。"**

这是新手脑子里最顽固的错误画面，也是"轻量线程"这个坏比喻的直接后果。纠正它只需要一个实验：

```kotlin
fun main() = runBlocking {
    repeat(5) { i ->
        launch {
            println("协程 $i 跑在 ${Thread.currentThread().name}")
            delay(10)
        }
    }
}
```

输出里 5 个协程打印的线程名，很可能是**同一个**（`main` 或某个 worker）。如果 launch 真启动线程，你该看到 5 个不同的线程名。

真相是：`launch` 做的事是"造一个任务对象，扔进调度器的队列"。线程是调度器池子里复用的，跟 launch 的次数毫无关系。你 launch 一万次，线程池还是那么几个线程在轮流取任务。**launch 造的是任务，不是线程。** 把这个画面换掉，后面所有章节的理解都会顺。
:::

::: interview
**开场问法**："runBlocking 和 launch 有什么区别？"

**追问链**（也是你的自检清单）：

1. 在 Android 主线程里调 runBlocking 会发生什么？——主线程被阻塞，界面冻结，5 秒后 ANR。
2. 为什么 runBlocking 会阻塞而 launch 不会？——runBlocking 的设计就是"堵当前线程等结果"；launch 是挂起式的，把任务交给调度器就返回。
3. 那 runBlocking 存在的意义是什么？——桥接阻塞世界和挂起世界，只用于 main 函数和单元测试。
4. launch 和 async 呢？——launch 无结果、异常立即抛；async 有结果（Deferred）、异常攒到 await() 才抛。
5. async 的异常如果一直不 await 会怎样？——异常丢失，静默失败。这是 async 最隐蔽的坑。

**两类回答的分水岭**：背书式回答能说出"runBlocking 阻塞、launch 不阻塞"，但说不清为什么 runBlocking 要存在（第 3 问），更不知道 async 的异常陷阱（第 5 问）。理解式回答的特征：能把三个构建器按"要不要结果、阻不阻塞、异常何时抛"三个维度讲成一张对比表，并且主动警告"主线程别碰 runBlocking"和"async 别忘了 await"这两个实战雷区。
:::

## 动手跑一下

亲手验证"launch 不创建线程"：下面这段开 5 个协程，观察它们打印的线程名是不是同一个。再试试把 `delay(10)` 删掉，看输出顺序怎么变（想想为什么）：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    repeat(5) { i ->
        launch {
            println("协程 " + i + " @ " + Thread.currentThread().name)
            delay(10)
            println("协程 " + i + " 恢复 @ " + Thread.currentThread().name)
        }
    }
}</code></pre>
</div>

---

**本章小结**：协程 = 自带存档点的任务单（Continuation + Job + 调度器），不是线程。三个构建器按"要不要结果、阻不阻塞"区分：launch 发射不管、async 并发取结果、runBlocking 堵门当桥（只在 main 和测试里用）。下一章是全书的第一个"啊哈时刻"——那张任务单上的"存档点"，编译器到底是怎么实现的？suspend 的本质。
