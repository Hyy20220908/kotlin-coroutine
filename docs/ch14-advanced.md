# 第 14 章 高级专题（选读）

> **本章回答的问题**：地基打完后，那些"用得少但拉开差距"的进阶件。

前面十三章是主干，覆盖了日常开发和面试的九成场景。这一章是选读的进阶件——它们不常用，但一旦遇到对应场景，懂和不懂就是"轻松解决"和"束手无策"的差别。每个专题都建立在前面的地基上，所以读这章的前提是主干已经扎实。不追求全懂，挑你需要的深入即可。

::: l1
## L1 直觉层：四个进阶件，各管一个特殊场景

用四个生活场景，先建立直觉：

- **CoroutineStart 四模式 = 点火的四种方式。** 有的点火就着（DEFAULT），有的点完先放着、要用才着（LAZY），有的一点着就不许反悔（ATOMIC），有的当场就着、不等派单（UNDISPATCHED）。
- **select = 多路竞速。** 同时问两个缓存源要数据，谁先回用谁，慢的那个直接不要——像打车时同时叫快车和出租，谁先到坐谁。
- **超时/重试/降级 = 办事的三手准备。** 去办事：等太久就走（超时），没办成就再跑一趟（重试），实在办不成就用备用方案（降级）。
- **CoroutineInterceptor = 流水线上的质检员。** 每个包裹（协程）经过流水线，质检员都经手一遍——可以在经手时贴个标签（日志）、记个时间（埋点）。

这四个件，分别对应"启动控制""多路选择""容错""横切增强"四类进阶需求。
:::

::: l2
## L2 机制层：四个专题的实战用法

**专题一：CoroutineStart 四模式。** `launch`/`async` 的第二个参数，控制协程"何时开始调度"：

- **`DEFAULT`（默认）**：立即安排调度，但可以被取消（如果调度前就被 cancel，就不跑了）。
- **`LAZY`**：创建但不调度，直到你手动 `start()` 或 `await()`/`join()`。适合"先建好、按需启动"的惰性任务。
- **`ATOMIC`**：立即调度，且**在第一个挂起点之前不可取消**。适合"开始执行就不许被打断"的原子操作。
- **`UNDISPATCHED`**：不调度，**在当前线程立即执行**到第一个挂起点，之后才交给调度器。适合"需要立刻在当前线程跑一段"的场景。

⚠️ 坑：`LAZY` 忘了 `start()` 就永远不跑；`ATOMIC` 有一段"不可取消窗口"，取消请求要等到第一个挂起点才生效。

**专题二：select 多路竞速。** 同时等多个挂起操作，谁先完成用谁：

```kotlin
suspend fun fetchFastest(): Data = select {
    async { fetchFromCache() }.onAwait { it }      // 缓存源
    async { fetchFromNetwork() }.onAwait { it }    // 网络源
    // 谁先 await 出结果，select 就返回谁
}
```

典型场景：多级缓存（内存 → 磁盘 → 网络，谁快用谁）、超时兜底（数据源 vs 定时器，谁先到用谁）。

**专题三：超时/重试/降级组合拳。** 这是生产环境的标配容错（第 12 章给过完整实现，这里提炼骨架）：

```kotlin
suspend fun <T> withResilience(
    times: Int = 3,
    timeoutMs: Long = 5000,
    fallback: suspend () -> T,
    block: suspend () -> T
): T {
    var delayMs = 1000L
    repeat(times - 1) {
        try {
            return withTimeout(timeoutMs) { block() }   // 超时
        } catch (e: Exception) {
            delay(delayMs); delayMs *= 2                // 指数退避重试
        }
    }
    return try {
        withTimeout(timeoutMs) { block() }
    } catch (e: Exception) {
        fallback()                                       // 最后降级
    }
}
```

**专题四：CoroutineInterceptor 拦截续传。** 协程的每次"恢复执行"（Continuation 被 resume）都会经过拦截器。自定义一个拦截器，就能在每次协程恢复时插入逻辑——日志、埋点、性能监控：

```kotlin
class LoggingInterceptor : AbstractCoroutineContextElement(ContinuationInterceptor),
    ContinuationInterceptor {
    override fun <T> interceptContinuation(continuation: Continuation<T>): Continuation<T> {
        log("协程即将恢复")
        return continuation   // 可以包装一层，加日志/计时
    }
}
```

**看懂这个，你就看懂了"调度器其实是拦截器的一种"**：`CoroutineDispatcher` 本身就实现了 `ContinuationInterceptor`——它"拦截"每次恢复，把恢复动作 dispatch 到对应线程。调度，本质就是拦截器在恢复时做的一次线程切换。
:::

::: l3
## L3 本质层：拦截器——协程的"横切"统一抽象

这一节只深挖一个点：**ContinuationInterceptor 为什么是协程里最优雅的扩展点。**

回到第 3 章：协程的执行，本质是 Continuation 不断被 `resumeWith` 调用的过程。每次挂起后恢复，都是一次 `resumeWith`。那么，如果我想在"每次恢复"这个动作上统一做点什么（切线程、记日志、计时），最优雅的办法是什么？

**是拦截 `resumeWith`。** `ContinuationInterceptor` 干的就是这件事：它包装原始的 Continuation，在每次 `resumeWith` 时先经过自己，再交给真正的 Continuation。于是——

- **调度器** = 拦截器，在恢复时把执行切到目标线程。
- **日志拦截器** = 拦截器，在恢复时打一条日志。
- **性能监控** = 拦截器，在恢复时记录时间戳。

**协程的"调度""日志""监控"这些看似无关的能力，被统一到了"拦截恢复"这一个抽象上。** 这是典型的"横切关注点"（cross-cutting concern）的解法——就像 AOP 之于 OOP，拦截器之于协程。它把"每次恢复都要做的事"从业务代码里剥离出来，收敛到一个可插拔的拦截点上。

理解到这一层，你对协程的认知就从"会用 API"上升到了"看懂了它的扩展机制设计"。这也是为什么面试里聊 CoroutineInterceptor 能拉开档次——它考察的不是你背了几个 API，而是你有没有看穿协程"拦截恢复"这个统一的扩展抽象。
:::

::: myth
**"CoroutineStart 随便选个默认就行。"**

`DEFAULT` 确实是 99% 场景的正确选择，但"随便选"的心态会在两个地方咬你：

**咬人点一：`LAZY` 不 start 永远不跑。** 有人用 `async(start = CoroutineStart.LAZY)` 想"惰性启动"，结果忘了 `start()` 也忘了 `await()`，任务创建了一年也没执行——还以为是协程坏了。LAZY 的契约是"你不点火，它永远躺着"，用了就必须有明确的启动动作。

**咬人点二：`ATOMIC` 的不可取消窗口。** 有人以为"cancel 了协程就该立刻停"，但 ATOMIC 模式下，协程在**第一个挂起点之前**是不可取消的——cancel 请求被挂起，直到第一个挂起点才生效。如果第一个挂起点之前是一段长计算，这段计算就是"不可取消的死区"。

所以 CoroutineStart 不是"随便选"——**DEFAULT 是默认，但选 LAZY/ATOMIC/UNDISPATCHED 时，你必须清楚自己在签一份不同的契约。** 不知道契约内容就用，迟早被咬。
:::

::: interview
**开场问法**："CoroutineStart 有几种？"

**追问链**（也是你的自检清单）：

1. 四种模式各自的行为？——DEFAULT 立即调度可取消 / LAZY 创建不调度待 start / ATOMIC 立即调度但首挂起点前不可取消 / UNDISPATCHED 当前线程立即执行到首挂起点。
2. UNDISPATCHED 和 Dispatchers.Unconfined 是一回事吗？——不是。UNDISPATCHED 是"启动时机"（立即在当前线程开始），Unconfined 是"调度策略"（不指定线程、恢复后跑在恢复它的线程上）。一个是 CoroutineStart，一个是 Dispatcher，两个维度。
3. LAZY 的坑？——忘了 start/await 就永远不执行。
4. ATOMIC 的坑？——第一个挂起点前不可取消，存在不可取消窗口。
5. 调度器和拦截器什么关系？——CoroutineDispatcher 实现了 ContinuationInterceptor，调度本质是拦截恢复时做线程切换。

**两类回答的分水岭**：背书式回答能背出四种模式的名字——但第 2 问（UNDISPATCHED vs Unconfined）是经典陷阱，很多人把这俩混为一谈，其实一个是启动时机、一个是调度策略。理解式回答的特征：能讲清四种模式各自的"契约"和坑（LAZY 不 start 不跑、ATOMIC 有不可取消窗口），能明确区分 UNDISPATCHED 和 Unconfined 是两个维度，还能聊到"调度器是拦截器的一种"这个设计统一性。能答出最后一问的，说明看穿了协程的扩展机制。
:::

## 动手跑一下

亲手验证"LAZY 不 start 不跑"：下面这段用 LAZY 启动一个协程，观察它是不是迟迟不执行，直到你调 `start()`。把 `start()` 那行注释掉，看协程是不是永远躺着：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    val lazyJob = launch(start = CoroutineStart.LAZY) {
        println("懒协程终于跑了")
    }
    println("launch 已返回，但懒协程还没跑")
    delay(500)
    println("500ms 过去了，它跑了吗？没有")
    println("手动点火……")
    lazyJob.start()
    delay(100)
}</code></pre>
</div>

---

**本章小结**：四个进阶件——CoroutineStart 控制启动时机（LAZY/ATOMIC 各有坑）、select 多路竞速、超时/重试/降级组合拳容错、CoroutineInterceptor 做横切增强。最深的一层：调度器是拦截器的一种，协程的调度/日志/监控被统一到"拦截恢复"这一个抽象上。到这里，主干和进阶都讲完了。剩下的，是把这份资料用活——按你的路径去读，在面试视角里自测，在动手跑一下里验证。协程这座山，你已经有了完整的地图。
