# 第 7 章 取消与异常：协程的社会契约

> **本章回答的问题**：协程怎么"体面地死"？

启动一个协程容易，让它干净利落地停下来难。取消是协程世界里最容易被误解、也最容易出事故的机制——它不像 `Thread.stop()` 那样一刀毙命，而是一套需要各方配合的"社会契约"。这一章讲透取消的真相，以及它和异常之间纠缠不清的关系。线上那些"页面早关了、任务还在跑"的诡异 bug，根子几乎都在这一章。

::: l1
## L1 直觉层：裁员给交接时间，不是保安架出去

把协程想象成员工，"取消"就是裁员。有两种裁法：

**野蛮裁法：保安直接架出去。** 人还在敲代码，保安冲进来架着就走，电脑没锁、文件没存、代码写到一半。——这是 Java 的 `Thread.stop()`：强行杀死线程。后果是灾难性的：线程可能正握着锁、改了一半的数据，强杀之后锁不释放、数据处于不一致的中间态，整个系统埋雷。这就是为什么 `Thread.stop()` 早被废弃。

**文明裁法：HR 先打招呼，给交接时间。** "你被裁了，今天把工作交接一下再走。"员工收到通知，把手头的事收尾（保存文件、释放资源、在 finally 里做清理），然后体面离开。——这是协程的 `cancel()`：它不强杀，而是**打招呼**。

但这里有个关键前提：**员工得配合。** 如果员工戴上降噪耳机埋头苦干，从不看通知、从不抬头（代码从不挂起、从不检查取消标志），那 HR 的通知他永远收不到，他就永远走不了。

这就是取消的核心认知：**取消是协作式的。** `cancel()` 只是发出一个"请你停下来"的请求，协程配不配合、什么时候停，取决于代码里有没有"响应取消"的机制。不是砍头，是打招呼。
:::

::: l2
## L2 机制层：cancel 的真相与响应取消的三件套

**`cancel()` 到底做了什么？** 两件事，而且只有两件：

1. 把 Job 的取消标志位置为 true（`isActive` 变 `false`）。
2. 在这个协程的**下一个挂起点**，抛出一个 `CancellationException`。

注意第二条的措辞——"下一个挂起点"。这意味着：**如果代码里没有挂起点，取消就永远不会生效。**

```kotlin
// 取消不了：循环里没有挂起点
val job = launch {
    var i = 0
    while (true) {          // 死循环，从不挂起
        i++
    }
}
delay(100)
job.cancel()   // 无效！协程永远停不下来
```

**响应取消的三件套**，让协作式取消真正落地：

1. **`isActive`**：手动检查标志位。适合 CPU 密集的循环——每次迭代看一眼"还被需要吗"：

```kotlin
val job = launch {
    var i = 0
    while (isActive) {      // 每次循环检查取消标志
        i++
        compute(i)
    }
}
```

2. **`ensureActive()`**：`isActive` 的"抛异常版"——如果已取消，直接抛 `CancellationException`。适合放在循环开头，一行搞定。

3. **`yield()`**：主动让出执行权。它既是挂起点（所以会响应取消），又把线程让给其他协程跑一圈。适合长循环里"既响应取消、又不独占线程"。

**⚠️ 灾难现场：吞掉 CancellationException。** 这是取消机制里最阴险的坑。`CancellationException` 是协程"体面死亡"的信号，一旦被你的 try-catch 吞掉，协程就变成僵尸：

```kotlin
val job = launch {
    try {
        delay(10000)
    } catch (e: Exception) {   // 把 CancellationException 也吞了！
        println("出错了，但我继续")
    }
    // 协程以为自己没死，继续往下跑 → 僵尸
    doSomethingElse()
}
job.cancel()   // 取消被吞，doSomethingElse 照样执行
```

正确姿势：`CancellationException` 要么不 catch，要么 catch 之后**重新抛出**：

```kotlin
try {
    delay(10000)
} catch (e: CancellationException) {
    // 做必要的清理……
    throw e   // 必须重新抛出，让取消走完
}
```

**⚠️ 另一个坑：finally 里做挂起清理。** 协程已取消，finally 块里再调挂起函数会立刻又抛 `CancellationException`（因为 Job 已是取消态）。想在取消后还能挂起（比如最后的网络上报），必须包 `withContext(NonCancellable)`：

```kotlin
try {
    work()
} finally {
    withContext(NonCancellable) {
        cleanup()   // 挂起式清理，取消后仍能执行
    }
}
```
:::

::: l3
## L3 本质层：为什么是协作式，以及异常的双向传播

**取消为什么设计成协作式，而不是强杀？** 这是 `Thread.stop()` 用血泪换来的教训。

`Thread.stop()` 的致命问题：它在任意时刻、任意位置强行杀死线程。线程此刻可能正握着一个锁、改着一个共享数据结构、写着一个文件——强杀之后，锁永远不释放（死锁）、数据改了一半（不一致）、文件写了一半（损坏）。**强杀制造的不是"干净的死亡"，是"不一致的烂摊子"。**

协作式取消的哲学是：**只有代码自己知道"在哪停下来是安全的"。** 挂起点就是代码主动声明的"这里停下来安全"——在挂起点之间，代码可能正处在"改共享状态改到一半"的临界区，不能停；到了挂起点，说明这一段告一段落，可以安全地停。所以取消被设计成"在挂起点抛异常"，把"何时停"的决定权交还给代码本身。这不是技术上的妥协，是深思熟虑的设计：**安全的取消，必然是协作的。**

**异常传播的两个方向**，这是理解协程异常的总纲：

- **孩子失败 → 上报给父。** 子协程抛出未捕获的异常，会传给父 Job，父 Job 取消（连带取消其他孩子）。这就是"一个失败全家陪葬"的来源（除非用 SupervisorJob）。
- **父取消 → 下传给子。** 父 Job 被取消，会递归取消所有子 Job。这就是"爹死子亡"。

这两个方向合起来，构成了 Job 树上异常与取消的完整闭环。而 `CancellationException` 在这个闭环里是个**特殊公民**：它是"正常取消"的信号，不是"错误"。所以——

**`CancellationException` 为什么要特殊对待？** 因为它不是失败，是"被要求停下"。协程框架看到 `CancellationException`，知道这是正常取消，不会把它当错误上报、不会触发 CEH、不会导致父 Job 取消其他孩子。可一旦你把它吞了（catch 住不抛），框架就收不到这个信号，协程该死不死了。**`CancellationException` 是协程的"死亡通知书"，吞掉它等于拒收死亡通知。**

**CEH 只能接"到根仍未处理"的异常。** 第 5 章已经说过，这里从传播机制再确认一次：异常沿 Job 树向上传，一路传到根协程还没人 catch，才轮到 CEH。`CancellationException` 永远走不到这一步（它被当作正常取消处理），所以 CEH 永远接不住取消——这也再次印证：取消和错误，是两套机制。
:::

::: myth
**"try-catch 包住整个 launch 就万事大吉。"**

这个写法的出发点是好的——"把所有异常都兜住，别让 App 崩"。但它兜住的东西里，混进了一个不该兜的：`CancellationException`。

```kotlin
// 看似稳妥，实则埋雷
viewModelScope.launch {
    try {
        val data = api.getData()
        updateUI(data)
    } catch (e: Exception) {   // CancellationException 也是 Exception！
        showError()
    }
}
```

后果链是这样的：用户退出页面 → `viewModelScope` 取消 → 协程在 `api.getData()` 的挂起点抛 `CancellationException` → 被你的 `catch (e: Exception)` 一把接住 → 协程以为自己只是"出了个普通错"，继续往下走 → 页面早销毁了，协程还在跑，还在 `updateUI`。**这就是"页面早没了、任务还在跑"的经典僵尸协程。**

正确的兜法，是把取消从"错误"里摘出来：

```kotlin
try {
    val data = api.getData()
    updateUI(data)
} catch (e: CancellationException) {
    throw e   // 取消不是错误，放行让它走完
} catch (e: Exception) {
    showError()   // 只兜真正的错误
}
```

一句话：**catch Exception 的时候，永远先把 CancellationException 摘出去重新抛。** 这是协程异常处理的第一铁律，违反它的代码，迟早在生产环境里变成僵尸。
:::

::: interview
**开场问法**："协程怎么取消？"

**追问链**（也是你的自检清单）：

1. cancel() 之后代码还在跑，是为什么？——cancel 只置标志位 + 在下一个挂起点抛异常；代码若没有挂起点也不检查 isActive，取消就不生效。
2. CPU 密集的循环怎么支持取消？——循环里检查 isActive，或用 ensureActive() / yield()。
3. CancellationException 为什么要特殊对待？——它是正常取消的信号不是错误；吞掉它协程变僵尸，框架也收不到取消信号。
4. finally 里能直接调挂起函数吗？——不能，Job 已取消会立刻再抛；要包 withContext(NonCancellable)。
5. 取消为什么是协作式而不是强杀？——Thread.stop() 的教训：强杀留下锁不释放、数据不一致的烂摊子；只有代码自己知道在哪停安全。

**两类回答的分水岭**：背书式回答会说"调 job.cancel() 就取消了"——第 1 问就直接卡壳（很多人根本不知道 cancel 后代码可能还在跑）。理解式回答的特征：能讲清"cancel = 置标志 + 挂起点抛异常"的机制，能主动提到"吞 CancellationException 变僵尸"这个实战大坑，并且能把"协作式"上升到 Thread.stop() 被废弃的设计哲学高度。能答出 NonCancellable 这个细节的，说明真踩过 finally 清理的坑。
:::

## 动手跑一下

亲手制造一个"僵尸协程"再救活它：下面这段吞掉了 CancellationException，运行看 `cancel()` 之后协程是不是还在跑。然后把 `catch (e: Exception)` 改成先 `catch (e: CancellationException) { throw e }`，对比结果：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    val job = launch {
        try {
            repeat(100) { i ->
                println("工作中 " + i)
                delay(200)
            }
        } catch (e: Exception) {
            println("吞掉了异常: " + e.javaClass.simpleName + "，但我还活着")
        }
        println("取消后我还在跑！—— 僵尸协程")
    }
    delay(700)
    println("发起取消")
    job.cancel()
    delay(500)
    println("main 结束")
}</code></pre>
</div>

---

**本章小结**：取消是协作式的社会契约——cancel() 只置标志位 + 在挂起点抛 CancellationException，代码要用 isActive/ensureActive/yield 主动响应。两条铁律：CancellationException 必须重新抛出（吞了变僵尸）；finally 里挂起要包 NonCancellable。取消设计成协作式，是 Thread.stop() 血泪教训的产物——只有代码自己知道在哪停安全。下一章换个大方向：协程之间怎么对话？Channel。
