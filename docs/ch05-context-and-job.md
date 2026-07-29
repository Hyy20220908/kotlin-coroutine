# 第 5 章 协程上下文与 Job 体系

> **本章回答的问题**：协程的"环境"是怎么组织、传递和覆盖的？

每个协程都不是真空里跑的——它带着一身的"环境信息"：在哪个线程跑、爹是谁、叫什么名字、出事了找谁。这些信息的容器叫**协程上下文（CoroutineContext）**，而其中最重要的一个成员是 **Job**。这一章把这套"环境系统"拆开，你会理解为什么协程的取消、异常、调度能那么精准地协同工作。

::: l1
## L1 直觉层：协程的行李箱

把协程想象成一个要出差的员工，它出门必带一个**行李箱**，里面装着四样标配：

- **车票（Dispatcher）**：去哪跑。后厨（Default）、外卖站（IO）、前台（Main）——决定这个协程在哪个线程/线程池执行。
- **工牌（Job）**：爹是谁、归谁管。写着它的直属上级，以及它的生死归谁管。这是行李箱里最重要的一样。
- **名牌（CoroutineName）**：叫什么名字。调试用，出问题时能在日志里认出"这是哪个协程"。
- **紧急联系人（CoroutineExceptionHandler）**：出事了找谁。协程抛了没人接的异常，按这个联系人处理。

关键点：**这个行李箱是"继承"的。** 一个协程启动子协程时，子协程默认把爹的行李箱整个复制一份，再按需替换其中某几样。比如爹在 IO 线程跑，子协程默认也在 IO 线程跑，除非你明确给它换张车票。

所以"上下文"不是什么神秘配置，就是协程出差带的那个包——**装着它的位置、归属、身份和应急预案，而且默认从爹那里继承。**
:::

::: l2
## L2 机制层：合并、覆盖与 Job 的一生

**上下文的 `+`：合并与覆盖。** 上下文用 `+` 组合，规则是"右边的覆盖左边的同类型元素"：

```kotlin
// 父上下文：Dispatchers.Default + 父Job
scope.launch(Dispatchers.Main + CoroutineName("加载器")) {
    // 这个协程的上下文 = 父上下文 + Dispatchers.Main + CoroutineName("加载器")
    // Dispatcher 被换成 Main，Job 新建（爹是 launch 的调用方），Name 换成"加载器"
}
```

记住一句话：**`+` 是"替换同类型"，不是"叠加"。** 你 `+ Dispatchers.Main`，换的是车票；`+ CoroutineName`，换的是名牌；但 Job 永远会新建一个（子 Job 挂在爹下面），这一点后面详说。

**`withContext`：临时换上下文。** 这是最常用的切换工具——在协程体内临时切到另一个上下文跑一段代码，跑完自动切回来：

```kotlin
suspend fun loadAndShow() {
    val data = withContext(Dispatchers.IO) {
        api.getData()          // 在 IO 线程跑网络请求
    }
    // 自动切回原来的上下文（比如 Main），更新 UI
    textView.text = data
}
```

`withContext` 的本质是"挂起当前协程，用新上下文恢复执行，完事再挂起、用旧上下文恢复"。它有真实的切换成本（两次调度），所以别在循环里频繁切。

**Job 的生命周期：一个状态机。** Job 从出生到死亡，走一条固定的状态线：

```
        launch 启动
New ──────────────► Active ──完成──► Completing ──► Completed（正常结束）
(新建)              (活跃) │           (收尾中)
                          │失败/取消
                          ▼
                     Cancelling ──► Cancelled（已取消）
                     (取消中)
```

日常你只需要关心三个状态标志：`isActive`（活着且在跑）、`isCompleted`（正常结束）、`isCancelled`（被取消）。但理解这条状态线有个实战价值：**取消不是瞬间完成的**——`cancel()` 之后 Job 进入 Cancelling（取消中），等所有子协程都收尾完才到 Cancelled。这就是为什么 `cancel()` 常常配 `join()` 一起用（`cancelAndJoin()`）：取消后等它真正收尾完再往下走。

**`SupervisorJob`：换爹不换树。** 普通 Job 的规矩是"一个孩子失败，爹取消，全家陪葬"。`SupervisorJob` 改了这条：孩子失败不上报给爹，爹不取消，其他孩子照跑。第 4 章的 `supervisorScope` 底层就是它。注意：**它只改"失败是否上报"，父子结构、取消下传全都在**——爹被取消时，孩子照样全陪葬。
:::

::: l3
## L3 本质层：类型安全的异构 Map，与 ThreadLocal 的高下之分

**上下文到底是什么数据结构？** 答案优雅得不像话：**一个类型安全的异构 Map。**

每个上下文元素（Dispatcher、Job、Name、Handler）都实现 `CoroutineContext.Element` 接口，每个元素自带一个唯一的 `Key`。上下文就是这些元素的集合，按 Key 存取：

```kotlin
// 取元素：按 Key 取
val dispatcher = coroutineContext[ContinuationInterceptor]  // 取调度器
val job = coroutineContext[Job]                             // 取 Job
val name = coroutineContext[CoroutineName]                  // 取名字
```

`+` 操作符的本质，就是往这个 Map 里放元素——同 Key 的覆盖，不同 Key 的共存。`Dispatchers.Main + CoroutineName("x")` 就是放两个不同 Key 的元素；再来一个 `Dispatchers.IO`，同 Key（调度器）覆盖掉 Main。这套设计干净利落地解决了"异构配置的传递"问题，而且类型安全（Key 关联了元素类型）。

**对比 ThreadLocal，高下立判。** 在协程出现之前，要在"一次调用的各个环节"间传上下文（比如追踪 ID、当前用户），Java 世界靠 `ThreadLocal`——把数据绑在线程上。但 ThreadLocal 在协程世界里**直接失效**，原因你在第 3 章已经知道：协程挂起后恢复，可能换了线程。绑在线程上的数据，协程一切换就丢。

上下文的解法高在哪？**它把数据绑在"协程"上，而不是"线程"上。** 协程挂起、恢复、换线程，上下文始终跟着协程走——因为它是协程对象的一部分，存在堆里，不依赖任何具体线程。这就是"随协程结构化传递，而非绑死线程"的含义。（真要在协程里用 ThreadLocal，得靠 `ThreadLocal.asContextElement()` 桥接，那是进阶话题。）

**SupervisorJob 的真相：它不是另一种 Job。** 看源码你会发现，`SupervisorJob()` 返回的还是 `Job` 的实现类，唯一的差别是重写了 `childCancelled()` 方法——普通 Job 里这个方法会向上传播取消（导致全家陪葬），SupervisorJob 里它直接返回 `false`（"我不认这个取消"）。**所谓 Supervisor，只是改了"孩子失败是否上报"这一个策略位，其余结构和普通 Job 一模一样。** 理解到这一层，你就不会再把 SupervisorJob 当成什么神秘的新物种。
:::

::: myth
**"CoroutineExceptionHandler 装哪都一样。"**

这是面试重灾区，也是线上事故的常客。很多人以为 CEH（CoroutineExceptionHandler）像 try-catch 一样，装在协程的任意层级都能接住异常。错得离谱。

真相是：**CEH 只对"根协程"的未捕获异常生效。** 异常在 Job 树里是向上传播的——子协程的异常会传给爹，爹再传给爷，一直传到根。CEH 只能接住"一路传到根、仍然没人处理"的异常。你把它装在某个中间层级的子协程上，异常传播时根本不在那一层停留，CEH 形同虚设。

```kotlin
// 无效：CEH 装在子协程上，接不住异常
scope.launch(CoroutineExceptionHandler { _, e -> log(e) }) {
    launch { throw RuntimeException("boom") }   // 这个异常直接传给根，绕过上面的 CEH
}

// 有效：CEH 装在根协程
val handler = CoroutineExceptionHandler { _, e -> log(e) }
val scope = CoroutineScope(Job() + handler)   // 装在根的上下文里
scope.launch { throw RuntimeException("boom") }  // 能被 handler 接住
```

一句话：**CEH 是"根协程的兜底网"，不是"随挂随用的创可贴"。** 装错位置，等于没装——而且最坑的是，装错了不报错、不警告，静默失效，直到线上异常没人接住你才发现。
:::

::: interview
**开场问法**："SupervisorJob 和普通 Job 有什么区别？"

**追问链**（也是你的自检清单）：

1. 异常在 Job 树里怎么传播？——孩子失败上报给爹，爹取消，递归取消所有孩子（普通 Job）。
2. SupervisorJob 改了哪一点？——孩子失败不上报，爹不取消，其他孩子照跑；但爹被取消时孩子照样陪葬。
3. CoroutineExceptionHandler 为什么有时不生效？——它只对根协程的未捕获异常生效，装在中间层等于没装。
4. withContext 会丢 Job 吗？——不会。withContext 换的是 Dispatcher 等元素，Job 会新建一个子 Job 挂在原 Job 下，父子关系保留，取消仍能传播。
5. 上下文到底是什么？——类型安全的异构 Map，元素按 Key 存取，`+` 是同 Key 覆盖。

**两类回答的分水岭**：背书式回答会说"SupervisorJob 就是子协程失败互不影响"——但第 3 问（CEH 失效）和第 4 问（withContext 与 Job）是照妖镜，靠背的人在这里必卡。理解式回答的特征：能说出 SupervisorJob 只是改了 `childCancelled` 的返回值（策略位），能讲清"失败传播"和"取消传播"是两个独立机制，并且明确警告 CEH 必须装在根上。能聊到"上下文是异构 Map、对比 ThreadLocal 绑协程不绑线程"这一层的，直接封顶。
:::

## 动手跑一下

亲手验证"CEH 装错位置等于没装"：下面这段把 CEH 装在子协程上，运行看异常是不是照样崩出来。再把 CEH 挪到最外层的 `launch` 上，对比结果：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    val handler = CoroutineExceptionHandler { _, e ->
        println("接住了: " + e.message)
    }
    // 错误示范：CEH 装在内层子协程，接不住
    val job = launch {
        launch(handler) {          // CEH 装在子协程上（错误位置）
            throw RuntimeException("内层炸了")
        }
    }
    job.join()
    println("程序结束")
}</code></pre>
</div>

---

**本章小结**：协程上下文是协程的行李箱——装着 Dispatcher（位置）、Job（归属）、Name（身份）、CEH（应急预案），默认从爹继承，`+` 是同类型覆盖。Job 是一棵有生命周期的树，SupervisorJob 只是改了"失败是否上报"的策略位。上下文本质是类型安全的异构 Map，绑协程不绑线程——这是它比 ThreadLocal 高明的根本。下一章聚焦行李箱里那张"车票"：调度器，看协程到底在哪里跑。
