# 第 3 章 挂起的本质

> **本章回答的问题**：suspend 到底发生了什么？

本章是全书地基，也是写作调性的样板章。以下为三层结构与双栏目的形态演示。

::: l1
挂起 = 存档，恢复 = 读档。

线程阻塞是"人站在游戏机前不动"；挂起是"存档关机走人，机器给别人玩，下次读档接着来"。状态机对象就是存档文件，局部变量存进 Continuation，线程被完整释放。所以 delay(1000) 期间线程可以跑别的协程——不是"等待更高效"，是根本没有等待发生。
:::

::: l2
挂起函数的三种结局：

1. **真挂起**——碰到挂起点（如 delay），函数返回 COROUTINE_SUSPENDED，线程被释放；
2. **直接返回**——没碰到挂起点，与普通函数调用毫无区别；
3. **恢复后继续**——调度器稍后拿着存档（Continuation）从挂起点继续。

核心事实：**suspend 不保证挂起**。
:::

::: l3
suspend 不是修饰符，是编译器指令。编译器对 suspend 函数做 CPS 变换：多出一个隐藏的 Continuation 参数，返回值变成 Object 以容纳 COROUTINE_SUSPENDED 哨兵。

这解释了"为什么 suspend 只能在协程或另一个 suspend 函数里调用"：第一条 Continuation 只有协程构建器（launch/async/runBlocking）造得出来。
:::

::: myth
**"delay 就是 sleep 的协程版。"**

delay 挂起让出线程，sleep 抱着线程死等。一个释放资源，一个占着资源——1000 个协程同时 delay 只要几个线程，1000 个线程同时 sleep 需要 1000 个线程。
:::

::: interview
**开场问法**："协程的挂起和线程阻塞有什么区别？"

**追问链**：挂起后线程干嘛去了 → 恢复时怎么知道从哪行继续 → 状态机存在哪 → suspend 编译后变成什么。

**理解式回答的特征**：能主动指出"suspend 函数不一定真挂起——没碰到真挂起点就是普通调用"。
:::

## 动手跑一下

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    println("协程开始，线程：" + Thread.currentThread().name)
    delay(1000)  // 挂起点：这里线程被释放，不是傻等
    println("一秒后恢复，线程：" + Thread.currentThread().name)
}</code></pre>
</div>
