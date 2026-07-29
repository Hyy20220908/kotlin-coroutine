# 第 8 章 Channel：协程间的对话

> **本章回答的问题**：两个协程之间怎么安全地交接数据？

前面七章讲的都是"一个协程自己怎么跑"。这一章开始讲"协程之间怎么配合"。当两个协程需要传递数据——一个生产、一个消费——怎么传才安全？答案是 Channel。它是协程世界的"传送带"，也是理解后面 Flow 设计动机的必经之路。

::: l1
## L1 直觉层：一条传送带

把 Channel 想象成工厂里连接两个工位的**传送带**：

- **放件人（生产者）** 在传送带这头放零件（`send`）。
- **取件人（消费者）** 在传送带那头取零件（`receive`）。
- 传送带**长度有限**。放满了，放件人就得停下手等——不是硬塞，是挂起等，等取件人取走一个腾出位置，再放。

这个"放满了就等"的机制，是 Channel 的灵魂。它天然解决了生产者-消费者模型里最头疼的**速率匹配**问题：生产快、消费慢，传送带满了生产者自动挂起；消费快、生产慢，传送带空了消费者自动挂起。两边速率再不一致，传送带都能把它们撮合到一起，而且全程没有一个线程被堵死——等待都是挂起，线程让出来了。

所以 Channel 是什么？**一条会"挂起"的传送带**：满了挂起放件人，空了挂起取件人，用挂起代替阻塞，实现两个协程之间安全、背压自知的数据交接。
:::

::: l2
## L2 机制层：四种容量，四种脾气

Channel 的行为由"容量"决定，四种容量对应四种完全不同的脾气：

**`Rendezvous`（默认，容量 0）：手递手。** 没有缓冲，放件人必须等取件人伸手来接，一手交一手接。`send` 会一直挂起，直到有 `receive` 来接走。像两人当面交接——我不放手，直到你接住。

```kotlin
val channel = Channel<Int>()   // 默认 Rendezvous
launch { channel.send(1); println("放完了") }  // send 挂起，直到有人 receive
launch { println("收到 " + channel.receive()) }
```

**`Buffered`（固定缓冲）：有货架。** 传送带上有 N 个位置，放满了放件人才挂起。适合"生产者偶尔爆发、消费者平稳"的削峰场景。

**`Conflated`（只留最新）：公告栏式。** 只保留最新一个值，新值来了直接覆盖还没被取走的旧值。适合"只关心最新状态"的场景——比如实时行情，旧价格没用了直接扔。

**`Unlimited`（无限缓冲）：小心内存。** 放件人永远不挂起，缓冲无限增长。⚠️ 消费者一旦跟不上，内存就无限涨——生产快消费慢的场景用它等于慢性 OOM。

**`produce` 构建器：一行启动一个生产者。** 手动 `launch { channel.send(...) }` 太啰嗦，`produce` 把"建 Channel + 启动生产协程"合并成一步，返回一个可直接 `receive` 的一端：

```kotlin
val numbers = produce {
    repeat(5) { send(it) }   // 生产 0..4
}
// 消费端直接取
for (n in numbers) println(n)
```

**fan-out / fan-in：多对多的经典模式。** Channel 天然支持多个协程同时取（fan-out：一个生产者，多个消费者抢任务）和多个协程同时放（fan-in：多个生产者汇入一个消费者）。这是它比"简单的队列"强大的地方——多生产者多消费者的任务分发，一个 Channel 就搞定。
:::

::: l3
## L3 本质层：CSP 模型，与"通过通信来共享内存"

**Channel 的思想源头是 CSP。** CSP（Communicating Sequential Processes，通信顺序进程）是 Tony Hoare 1978 年提出的并发模型——没错，就是那个发明快速排序的 Hoare。它的核心主张是：**并发实体之间不共享状态，只通过"通信"传递数据。** Go 的 channel、Kotlin 的 Channel，都是 CSP 的直系后代。

CSP 有一句纲领性的话，是理解 Channel 乃至所有并发设计的钥匙：

> **"不要通过共享内存来通信，要通过通信来共享内存。"**
> （Do not communicate by sharing memory; share memory by communicating.）

前半句是传统并发的老路：多个线程读写同一块内存，靠锁来防止打架。这条路的病根是——**共享状态 + 锁 = 复杂度的爆炸**。锁的顺序、粒度、死锁、活锁，每一个都是线上事故的温床。

后半句是 CSP 的新路：内存（数据）不共享，谁要用数据，通过"通信"（发消息）来拿。数据永远只在一个协程手里流转，从一个协程"流"到另一个协程，没有共享，自然没有打架，自然不需要锁。**Channel 就是这句话在 Kotlin 的落地形态**：数据通过 send/receive 在协程间传递，所有权随之转移，共享状态被消灭了。

**`send` 的挂起机制 = 无阻塞的阻塞队列。** 概念上 Channel 很像 `BlockingQueue`（满了生产者等、空了消费者等），但实现上有本质区别：BlockingQueue 的"等"是阻塞线程，Channel 的"等"是挂起协程。`send` 发现满了，是把当前协程挂起、登记到等待队列，线程被释放去跑别的协程；位置腾出来后，挂起的协程被恢复。**同样的"等待语义"，一个占着线程，一个释放线程**——这就是 Channel 比 BlockingQueue 更适合高并发的原因。
:::

::: myth
**"Channel 就是 Kotlin 版 BlockingQueue。"**

这句话错在只看行为、不看灵魂。行为上它们确实像：都是"满了等、空了等"的队列。但灵魂完全不同：

- **BlockingQueue 的等待是阻塞**：线程被 `park` 住，占着线程资源干等，等的过程中这个线程什么都干不了。
- **Channel 的等待是挂起**：协程挂起，线程被释放去执行其他协程，等待期间零线程占用。

这个区别在高并发下是生死之别。一万个生产者等一万个消费者，用 BlockingQueue 需要一万个线程在那儿干等（内存爆炸）；用 Channel，这一万个等待只是堆上一万个挂起的协程对象，实际干活的线程还是那么几个。

所以正确的说法是：**Channel 在功能上对标 BlockingQueue，在机制上是"挂起版"的 BlockingQueue。** 把它简单理解成"Kotlin 版 BlockingQueue"，你就完全没 get 到它存在的意义——它的意义恰恰是"不用阻塞也能实现阻塞队列的语义"。
:::

::: interview
**开场问法**："Channel 和 Flow 怎么选？"

**追问链**（也是你的自检清单）：

1. 什么场景 Channel 不可替代？——多生产者多消费者的任务分发、需要精确控制速率的解耦、纯事件管道（一次性、点对点）。
2. 为什么官方现在主推 Flow？——Flow 是更高层的抽象，自带丰富的操作符（map/filter/flatMap...）、背压处理、与协程深度集成；Channel 是底层原语，裸用容易出错（忘了 close、异常处理繁琐）。
3. Channel 和 Flow 的冷热区别？——Channel 是"热"的：不管有没有人 receive，send 都会发（缓冲允许的话）；Flow 是"冷"的：没有 collect 就不生产。
4. Channel 用完要做什么？——close()。不 close，消费者的 for 循环永远等下一个元素，协程泄漏。
5. Conflated Channel 和 StateFlow 像吗？——像，都是"只留最新"。这也是 StateFlow 底层借鉴了 conflated 思想的原因。

**两类回答的分水岭**：背书式回答会说"Channel 是协程间通信的，Flow 是数据流"——这是正确的废话，等于没答。理解式回答的特征：能点出 Channel 是热流、Flow 是冷流这个本质区别（第 3 问），能说出"Channel 是底层原语、Flow 是高层抽象"的定位差异，并且知道 Channel 要 close（第 4 问，这是裸用 Channel 最常踩的坑）。能把"Channel 适合多生产者多消费者、Flow 适合单源数据流"讲清楚的，说明真理解了两者的设计分工。
:::

## 动手跑一下

亲手感受"传送带的背压"：下面这段用一个容量为 2 的 Buffered Channel，生产者发得快、消费者取得慢，观察生产者是怎么被"卡住"的（看打印的时间顺序）。把容量改成 `Channel.UNLIMITED` 或 `Channel.CONFLATED`，对比行为差异：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
import kotlinx.coroutines.channels.*
fun main() = runBlocking {
    val channel = Channel&lt;Int&gt;(capacity = 2)   // 容量 2 的传送带
    launch {   // 生产者：发得快
        repeat(6) {
            channel.send(it)
            println("放入 " + it)
        }
        channel.close()
    }
    launch {   // 消费者：取得慢
        for (item in channel) {
            delay(300)
            println("取出 " + item)
        }
    }
}</code></pre>
</div>

---

**本章小结**：Channel 是协程间的传送带——满了挂起生产者、空了挂起消费者，用挂起代替阻塞实现安全的数据交接。四种容量四种脾气（Rendezvous 手递手 / Buffered 削峰 / Conflated 留最新 / Unlimited 小心内存）。思想源头是 CSP："通过通信来共享内存"。它是底层原语，官方现在主推更高层的 Flow——下一章就讲 Flow，看异步数据流怎么优雅地变换和汇聚。
