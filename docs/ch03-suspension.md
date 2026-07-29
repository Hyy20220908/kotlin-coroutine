# 第 3 章 挂起的本质

> **本章回答的问题**：suspend 到底发生了什么？

这是全书的地基。Kotlin 协程的一切——结构化并发、调度、取消、Flow——全部建立在"挂起"这一个机制之上。这一章读透了，后面每一章都是顺水推舟；这一章含糊过去，后面全是死记硬背。所以无论你从哪条路径进来，本章都值得放慢速度。

::: l1
## L1 直觉层：存档、放手、走人

想象你在玩一款单机游戏，打到一半，你妈喊你吃饭。你有三种选择：

**选择一：人站在游戏机前不动。**"等我打完这一关！"游戏还在跑，但你人钉死在那儿，饭凉了，你妈火了。——这是**阻塞**。机器没闲着，但"你"这个执行者被独占，什么别的都干不了。

**选择二：暂停、存档、关机，去吃饭。**游戏机让给你弟玩，你回来开机读档，从上次的地方接着打。——这是**挂起**。关键动作有三个：存档、放手、走人。注意，没有一个动作叫"等待"。

**选择三：直接关机不存档。**回来从头打。——这是没有存档机制的下场，也是为什么挂起必须有个"存档文件"。

这个类比里藏着协程最核心的一条认知：**存档是挂在"游戏"上的，不是挂在"游戏机"上的。** 你弟用同一台游戏机玩他自己的存档，互不干扰。协程就是"游戏进度 + 存档"，线程只是执行它的机器。这就是为什么一个线程能跑成千上万个协程——每个协程自带存档，轮到谁上线，读谁的档。

所以"阻塞"和"挂起"的分界线只有一条：**等待期间，机器归谁。** 抱着机器死等，是阻塞；存档放手把机器让出来，是挂起。协程里那个"到点叫你回来"的闹钟功能（后面你会认识它叫 `delay`），做的事情就是：登记一个闹钟 → 存档 → 把线程还回去 → 闹钟响了 → 读档继续。

读完这层，你脑子里应该留下一个画面："挂起"是一个主动动作——**存档、放手、走人**，而不是一种被动的"等待"。这个画面，用一张流程图钉死：

<svg viewBox="0 0 800 280" xmlns="http://www.w3.org/2000/svg" style="max-width: 100%; height: auto; background: var(--vp-c-bg-soft); border-radius: 8px; padding: 16px;">
  <defs>
    <marker id="arrowhead" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
      <polygon points="0 0, 10 3, 0 6" fill="var(--vp-c-text-2)" />
    </marker>
  </defs>
  
  <!-- 标题 -->
  <text x="400" y="30" text-anchor="middle" font-size="16" font-weight="600" fill="var(--vp-c-text-1)">挂起与恢复的完整流程</text>
  
  <!-- 步骤 1: 协程运行 -->
  <rect x="50" y="60" width="140" height="60" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="120" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">1. 协程运行</text>
  <text x="120" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">线程 1 上执行</text>
  
  <!-- 箭头 1→2 -->
  <line x1="190" y1="90" x2="230" y2="90" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  
  <!-- 步骤 2: 遇到挂起点 -->
  <rect x="230" y="60" width="140" height="60" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b" stroke-width="2"/>
  <text x="300" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">2. 遇到挂起点</text>
  <text x="300" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">delay(1000)</text>
  
  <!-- 箭头 2→3 -->
  <line x1="370" y1="90" x2="410" y2="90" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  
  <!-- 步骤 3: 存档 -->
  <rect x="410" y="60" width="140" height="60" rx="8" fill="#8b5cf6" opacity="0.15" stroke="#8b5cf6" stroke-width="2"/>
  <text x="480" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">3. 存档</text>
  <text x="480" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">label=1, 变量入状态机</text>
  
  <!-- 箭头 3→4 -->
  <line x1="550" y1="90" x2="590" y2="90" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  
  <!-- 步骤 4: 放手 -->
  <rect x="590" y="60" width="140" height="60" rx="8" fill="#ef4444" opacity="0.15" stroke="#ef4444" stroke-width="2"/>
  <text x="660" y="85" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">4. 放手</text>
  <text x="660" y="105" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">返回哨兵, 线程释放</text>
  
  <!-- 中间状态: 线程自由 -->
  <rect x="230" y="150" width="320" height="50" rx="8" fill="var(--vp-c-bg)" stroke="var(--vp-c-divider)" stroke-width="1.5" stroke-dasharray="5,5"/>
  <text x="390" y="172" text-anchor="middle" font-size="12" font-weight="600" fill="var(--vp-c-text-1)">线程 1 自由了 → 去执行其他协程</text>
  <text x="390" y="190" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">状态机躺在堆里, 闹钟倒计时中…</text>
  
  <!-- 箭头 4→5 (向下) -->
  <line x1="660" y1="120" x2="660" y2="175" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  <line x1="660" y1="175" x2="550" y2="175" stroke="var(--vp-c-text-2)" stroke-width="2"/>
  
  <!-- 步骤 5: 闹钟响 -->
  <rect x="50" y="220" width="140" height="50" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b" stroke-width="2"/>
  <text x="120" y="242" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">5. 闹钟响</text>
  <text x="120" y="260" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">1秒到, 重新入队</text>
  
  <!-- 箭头 5→6 -->
  <line x1="190" y1="245" x2="230" y2="245" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  
  <!-- 步骤 6: 读档恢复 -->
  <rect x="230" y="220" width="140" height="50" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="300" y="242" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">6. 读档恢复</text>
  <text x="300" y="260" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">线程 2 上, label=1 继续</text>
  
  <!-- 箭头 6→7 -->
  <line x1="370" y1="245" x2="410" y2="245" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead)"/>
  
  <!-- 步骤 7: 执行完毕 -->
  <rect x="410" y="220" width="140" height="50" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="480" y="242" text-anchor="middle" font-size="13" font-weight="600" fill="var(--vp-c-text-1)">7. 执行完毕</text>
  <text x="480" y="260" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">协程结束</text>
  
  <!-- 关键提示 -->
  <text x="620" y="245" text-anchor="start" font-size="11" fill="var(--vp-c-text-2)" font-style="italic">全程零线程阻塞</text>
</svg>

后面 L2、L3 会把这个画面拆成机制和源码，但如果你只带走一句话，就是这句。
:::

::: l2
## L2 机制层：挂起函数的三种结局

这一节回答：**一个 suspend 函数被调用时，实际会发生什么？**

答案出乎意料地朴素：只有三种结局。

**结局一：直接返回——根本没挂起。**

```kotlin
suspend fun getUserName(): String {
    return "小贺"   // 函数体里没有任何挂起操作
}
```

这个函数虽然顶着 `suspend` 关键字，但执行过程和普通函数一模一样：进来、执行、返回，线程全程没动地方。IDE 甚至会提示你 `redundant suspend modifier`（多余的 suspend 修饰）——这个警告本身就是证据：**suspend 不保证挂起，它只保证"允许挂起"。**

**结局二：真挂起——碰到挂起点，线程被释放。**

函数体里调用了真正会挂起的函数（比如 `delay`、网络库的挂起请求），执行到那一行时：当前进度被打包成一个"存档对象"，函数向上返回一个特殊信号，线程当场解放，去干别的活。

**结局三：恢复——调度器拿着存档回来。**

挂起时协程把"剩余工作 + 唤醒条件"登记给了调度器（`delay` 登记的是定时唤醒；网络库登记的是响应到达唤醒）。条件满足后，调度器把这个存档重新扔进某个线程，从挂起的那一行继续执行。

看一段把三种结局串起来的代码：

```kotlin
fun main() = runBlocking {
    launch {
        println("A：开始 @ ${Thread.currentThread().name}")
        delay(1000)                                  // 挂起点：A 存档，线程解放
        println("A：恢复 @ ${Thread.currentThread().name}")
    }
    launch {
        println("B：开始 @ ${Thread.currentThread().name}")
        delay(500)                                   // 挂起点：B 存档
        println("B：恢复 @ ${Thread.currentThread().name}")
    }
    println("main：两个协程都已发射，我继续干别的")
}
```

预期输出（注意顺序和时间）：

```
A：开始 @ main
B：开始 @ main
main：两个协程都已发射，我继续干别的
B：恢复 @ main     ← 约 0.5 秒后
A：恢复 @ main     ← 约 1 秒后
```

全程只有一个 `main` 线程在工作。A 挂起后，线程去启动了 B；B 挂起后，线程回到 main 继续打印；闹钟先后响了，B、A 依次读档。**这就是"一个线程跑多个协程"的现场。**

两个必须记住的边界事实：

1. **哪里算挂起点？** suspend 函数体内调用其他 suspend 函数的位置，都是"潜在挂起点"。是否真挂起，取决于被调函数那一刻是否真的挂——`delay` 会，上面那个 `getUserName` 不会。
2. ⚠️ **恢复后不保证是原来的线程。** 上面例子里恰好都是 `main`（runBlocking 是单线程事件循环），但在 `Dispatchers.Default` 这类多线程调度器上，挂起前在 1 号线程、恢复后在 5 号线程是常态。推论：**挂起函数里不准依赖 ThreadLocal**——你在哪个线程这件事，挂起一次就可能作废。这个坑到第 5 章会展开，现在先记住结论。
:::

::: l3
## L3 本质层：编译器的两刀

这一节回答：**编译器对一个 suspend 函数到底做了什么手脚？** 理解了这节，L2 的所有"规则"都会变成"必然推论"。

`suspend` 不是修饰符，是给编译器的指令。编译器收到指令后砍两刀。

**第一刀：改签名。**

你写的：

```kotlin
suspend fun getUser(id: String): User
```

编译后（人话版）：

```kotlin
fun getUser(id: String, completion: Continuation<User>): Any?
```

两处变化，每一处都有使命：

- **尾巴上多一个隐藏参数 `Continuation`**——一份"完事之后怎么继续"的说明书，里面装着回调（结果给谁）和上下文（在哪个调度器、哪个 Job 下继续）。
- **返回值变成 `Any?`**——因为它现在要装两种东西：正常结果（一个 `User`），或者一个特殊哨兵 `COROUTINE_SUSPENDED`（kotlin.coroutines.intrinsics），含义是"我挂起了，返回值还没生出来，别等了"。

调用方拿到返回值先检查：是哨兵？说明函数没执行完，我自己也得跟着挂起，把哨兵继续向上传。哨兵就这样一级一级传回协程构建器，线程到此彻底释放。**挂起的传播，本质是这个哨兵沿调用链上传。**

**第二刀：造状态机。**

如果函数里只有一个挂起点，改签名就够了。但真实函数往往有多个挂起点、还有局部变量：

```kotlin
suspend fun loadPage(): Page {
    val user = fetchUser()      // ← 挂起点 1
    val feed = fetchFeed(user)  // ← 挂起点 2
    return render(feed)
}
```

挂起点 1 挂起时，`user` 还没生出来；挂起点 2 挂起时，`user` 必须被记住。线程的调用栈是跟着线程走的——线程走了，栈就没了。所以编译器为每个这样的函数生成一个**状态机类**（`SuspendLambda`，kotlin-stdlib），把函数"拍扁"成它（教学简化版，真实字节码丑十倍但逻辑一致）：

```kotlin
class LoadPageStateMachine(completion: Continuation<Page>) : ContinuationImpl(completion) {
    var label = 0            // 进度书签：执行到第几个挂起点
    var user: User? = null   // 局部变量提升为字段——这就是"存档内容"
    var feed: Feed? = null

    override fun invokeSuspend(result: Result<Any?>): Any? = when (label) {
        0 -> {                                   // 第一次进来
            label = 1                            // 先写书签
            val r = fetchUser(this)              // 把自己当 Continuation 传下去
            if (r == COROUTINE_SUSPENDED) r      // 真挂起：返回哨兵，向上传
            else { user = r as User; invokeSuspend(result) }   // 没挂起：原地继续
        }
        1 -> {                                   // 从挂起点 1 读档回来
            user = result.getOrThrow() as User   // 取回上次的结果
            label = 2
            val r = fetchFeed(user!!, this)
            if (r == COROUTINE_SUSPENDED) r
            else { feed = r as Feed; invokeSuspend(result) }
        }
        else -> render(feed!!)                   // 从挂起点 2 回来，收尾
    }
}
```

三个要害，全部对应 L1 的画面：

1. **`label` 就是书签。** 恢复时调度器最终调到 `BaseContinuationImpl.resumeWith()`（kotlin-stdlib），它转调 `invokeSuspend`，`label` 告诉函数从哪一行继续——这就是"读档定位"。
2. **局部变量住在状态机对象的字段里，不住在线程栈上。** 对象在堆上，线程走不走它都在——这就是"存档挂在游戏上，不挂在游戏机上"。
3. **状态机把自己（this）当作 Continuation 传给下一个挂起函数。** 下一个函数挂起时也往"它"里面恢复——挂起链就是这样串起来的。

**现在，"为什么 suspend 只能在协程或其他 suspend 函数里调用"不再需要背诵。** 调用 suspend 函数必须递一个 Continuation 进去。你的 Continuation 从哪来？要么你是 suspend 函数（编译器塞给你），要么你是协程构建器——`launch`/`async`/`runBlocking` 会调用 `startCoroutine`（kotlin.coroutines）亲手造出第一条 Continuation。顺着任何一条 suspend 调用链向上追，终点一定是某个构建器。**构建器是"普通世界"和"挂起世界"的边界，这不是语法限制，是因果链。**

最后一句设计哲学，理解 Kotlin 协程的立身之本：给 JVM 加"可暂停的计算"有两条路线——Project Loom 选择在 JVM 层面做（虚拟线程，运行时保存/恢复栈），Kotlin 选择在编译器层面做（CPS 变换，把栈搬进堆上的对象）。前者要新版 JVM 配合，后者纯编译器魔法，所以同一套协程模型能跑在 Android 的老 ART、Kotlin/Native、Kotlin/JS 上。你现在写的每一行 suspend，都是这个选择的受益者。

---

**再往下钻一层：真实的字节码长什么样。** 上面那个 `LoadPageStateMachine` 是教学简化版，真实的编译产物更"丑"但逻辑一致。用 `javap -c` 反编译一个 suspend 函数，你会看到（关键片段，已注释）：

```java
// 真实字节码的人话版（loadPage 编译后）
public final Object loadPage(Continuation<? super Page> $completion) {
    // 1. 复用或新建状态机：如果 $completion 已经是本函数的状态机，直接复用（关键优化）
    Object $continuation = $completion instanceof LoadPageStateMachine
        ? $completion
        : new LoadPageStateMachine($completion);

    // 2. 从状态机里读 label 和局部变量
    LoadPageStateMachine sm = (LoadPageStateMachine) $continuation;
    Object result = sm.result;          // 上次挂起的返回值
    int label = sm.label;               // 进度书签

    // 3. 巨大的 switch(label)：跳到对应挂起点继续
    switch (label) {
        case 0:
            sm.label = 1;                          // 先写书签
            result = fetchUser(sm);                // 调下一个挂起函数
            if (result == COROUTINE_SUSPENDED)     // 真挂起？
                return COROUTINE_SUSPENDED;        // 返回哨兵，向上传
            // 没挂起：fall through 到 case 1 继续
        case 1:
            User user = (User) result;             // 取回上次结果
            sm.user = user;                        // 局部变量存进状态机
            sm.label = 2;
            result = fetchFeed(user, sm);
            if (result == COROUTINE_SUSPENDED)
                return COROUTINE_SUSPENDED;
        case 2:
            Feed feed = (Feed) result;
            return render(feed);                   // 收尾，返回真实结果
    }
}
```

三个比简化版更真的细节：

1. **状态机复用优化**：`$completion instanceof LoadPageStateMachine` 这行是关键——如果一个 suspend 函数在循环里被调多次，编译器**复用同一个状态机对象**，而不是每次 new 一个。这是性能优化，但也解释了为什么状态机类要设计成"可重置"的。
2. **`sm.result` 字段**：真实状态机不只用 `label` 记进度，还用 `result` 字段存"上次挂起返回的值"。恢复时从 `result` 取回，这就是"读档"的物理实现。
3. **fall-through 的 switch**：真实字节码用 `switch(label)` + fall-through，而不是简化版的 `when`。`label` 从 0 开始，每个挂起点 +1，恢复时直接跳到对应 case——这就是"从哪行继续"的底层答案。

**`startCoroutine` 的完整调用链**（从 `launch` 到第一条 Continuation 的诞生）：

```kotlin
// 你写的
scope.launch { block }

// 内部调用链（kotlinx.coroutines 1.10.x）
launch → StandaloneCoroutine.start(DEFAULT, block)
       → block.startCoroutineCancellable(completion)
       → createCoroutineUnintercepted(block, completion)   // 造第一条 Continuation
       → intercepted()                                       // 包上调度器拦截
       → resumeCancellableWith(Result.success(Unit))         // 触发第一次恢复
```

`createCoroutineUnintercepted` 是分水岭：它把你的 `block`（一个 suspend lambda）和 `completion`（协程的 Continuation）拼成第一条完整的 Continuation——**这就是"普通世界"和"挂起世界"的焊接点**。之后 `intercepted()` 给它包上调度器（第 14 章的拦截器），`resumeCancellableWith` 触发第一次执行——协程就此启动。

**挂起点的判定规则**（编译器怎么知道哪里是挂起点）：编译器扫描 suspend 函数体，**凡是调用了另一个 suspend 函数的位置，就是潜在挂起点**。注意是"潜在"——是否真挂起，取决于被调函数那一刻是否返回 `COROUTINE_SUSPENDED`。比如 `getUserName()`（第 L2 节那个不挂起的例子）虽然顶着 suspend，但它体内没有真挂起点，所以编译器不会为它生成状态机（或生成一个永远走 case 0 的退化状态机）。**挂起点是编译期判定的，真挂起是运行期发生的**——这两个时间点别搞混。
:::

::: myth
**"delay 就是 sleep 的协程版。"**

这是流传最广、危害最大的一句错话，实验见真章：

```kotlin
// 实验 A：1000 个 delay
fun main() = runBlocking {
    repeat(1000) { launch { delay(5000) } }
    println("1000 个协程全部启动")   // 秒出，线程数毫无波澜
}

// 实验 B：1000 个 sleep（别轻易跑）
fun main() {
    repeat(1000) { thread { Thread.sleep(5000) } }   // 约 1GB 栈空间起步
}
```

数字说明一切：delay 期间，一个协程只是堆上的一个状态机对象，KB 级；sleep 的线程是操作系统调度的执行流，默认约 1MB 栈。**一个是存档，一个是活人。** 把 delay 当 sleep 理解，你就永远算不清"为什么协程能开十万、线程开一万就炸"这笔账。
:::

::: interview
**开场问法**："协程的挂起和线程阻塞有什么区别？"

**追问链**（也是你的自检清单）：

1. 挂起后线程干嘛去了？——回调度器，执行其他待调度的协程。
2. 恢复时怎么知道从哪行继续？——状态机的 label 字段。
3. 状态机存在哪？局部变量怎么办？——堆上的 Continuation 对象，局部变量是它的字段。
4. suspend 编译后变成什么样？——多一个 Continuation 参数、返回值变 Any?、生成状态机类。
5. suspend 函数一定会挂起吗？——不一定，没碰到真挂起点就是普通调用。

**两类回答的分水岭**：背书式回答止步于"挂起是非阻塞的、轻量的"——五个追问一个都接不住。理解式回答的特征：能从存档/读档一路讲到 CPS 和状态机，并且主动补出第 5 条（多数人背不出来这一条），顺带提醒"恢复后可能换了线程"。
:::

## 动手跑一下

下面这段就是 L2 的演示代码，可以直接改数字、加协程，观察输出顺序的变化（比如把 B 的 delay 改成 1500，猜猜谁先恢复）：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    launch {
        println("A：开始 @ " + Thread.currentThread().name)
        delay(1000)
        println("A：恢复 @ " + Thread.currentThread().name)
    }
    launch {
        println("B：开始 @ " + Thread.currentThread().name)
        delay(500)
        println("B：恢复 @ " + Thread.currentThread().name)
    }
    println("main：两个协程都已发射，我继续干别的")
}</code></pre>
</div>

---

**本章小结**：挂起 = 存档（状态机对象）、放手（哨兵上传、线程释放）、走人（调度器持档待醒）。下一章要回答的问题是：当协程不止一个而是成百上千个，谁来管它们的生老病死、谁来保证"页面关了任务必须陪葬"？——结构化并发，Kotlin 协程的灵魂。
