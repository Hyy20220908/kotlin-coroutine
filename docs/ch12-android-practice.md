# 第 12 章 Android 实战：协程的正确打开方式

> **本章回答的问题**：在真实 App 架构里，协程各就各位长什么样？

前十章把协程的原理拆了个底朝天，这一章把它们装回 Android 的真实架构里。ViewModel、Repository、Room、Retrofit、WorkManager——这些组件和协程怎么配合？一套现代 Android 架构里，协程应该站在哪些位置？这一章是把"懂原理"变成"会干活"的关键一章，也是 Android 读者的主战场。

::: l1
## L1 直觉层：跟组件同寿命的任务总管

第 4 章说过"每个协程都该有爹"。在 Android 里，这个"爹"就是各种 **Scope**，它们是"跟组件同寿命的任务总管"：

- **`viewModelScope`**：ViewModel 的总管。ViewModel 活多久，它管的协程就活多久；ViewModel 一销毁（`onCleared`），总管立刻把手下所有协程全部解散。
- **`lifecycleScope`**：Activity/Fragment 的总管。页面销毁（onDestroy），手下协程全部陪葬。

这就是 Android 用协程的核心心法：**你永远不自己造协程、自己管取消，而是把协程交给这些"总管"，让组件的生命周期自动替你管理。** 页面关了，任务自动停；ViewModel 没了，请求自动取消——你不用写一行取消代码，结构化并发在框架层面帮你做完了。

所以"Android 里怎么用协程"的第一答案不是某个 API，而是：**把每个协程挂到正确的总管（Scope）上，剩下的交给生命周期。** 挂对了总管，内存泄漏、僵尸协程这些破事，框架替你挡掉一大半。
:::

::: l2
## L2 机制层：一套完整的现代架构范式

把前面所有章节串起来，看一个"从数据库到 UI"的完整数据流该怎么写。这是当前 Android 官方推荐的标准范式：

**第一层：Repository 暴露 suspend 函数和 Flow。**

```kotlin
class UserRepository(private val api: Api, private val dao: UserDao) {
    // 一次性操作：suspend 函数
    suspend fun refreshUser(id: String) {
        val user = api.getUser(id)      // Retrofit suspend，自动挂起
        dao.insert(user)                // Room suspend，自动挂起
    }
    // 持续观察：返回 Flow（Room 直接支持）
    fun observeUser(id: String): Flow<User> = dao.observeById(id)
}
```

**第二层：ViewModel 用 viewModelScope，暴露 StateFlow。**

```kotlin
class UserViewModel(private val repo: UserRepository) : ViewModel() {
    private val userId = "xxx"

    // UI 状态：冷流烤热成 StateFlow
    val uiState: StateFlow<UiState> = repo.observeUser(userId)
        .map { UiState.Success(it) as UiState }
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(5000),
            initialValue = UiState.Loading
        )

    // 一次性操作：viewModelScope.launch
    fun refresh() {
        viewModelScope.launch {
            try {
                repo.refreshUser(userId)
            } catch (e: Exception) {
                _events.emit(Event.Error(e.message))   // 事件用 SharedFlow
            }
        }
    }
}
```

**第三层：UI 用 repeatOnLifecycle 收集。**

```kotlin
lifecycleScope.launch {
    repeatOnLifecycle(Lifecycle.State.STARTED) {
        viewModel.uiState.collect { state -> render(state) }
    }
}
```

**这套范式的分工，每一层都用对了前面章节的原理**：Repository 用 suspend（一次性）和 Flow（持续观察）；ViewModel 用 viewModelScope（总管）+ stateIn（烤热）+ StateFlow（状态）/SharedFlow（事件）；UI 用 repeatOnLifecycle（可见才收集）。一条数据从数据库流到屏幕，每个环节都有正确的协程容器。

**生态的无缝集成**：Retrofit 的接口方法直接声明 `suspend`（`@GET suspend fun getUser(): User`），Room 的 DAO 方法直接声明 `suspend` 或返回 `Flow`，WorkManager 用 `CoroutineWorker`（`doWork()` 就是 suspend 函数）。**这些库把"挂起"做进了 API 里，你写的每一行业务代码天然就是挂起函数，不用手动包线程。**

**超时与重试的实战写法**：

```kotlin
suspend fun fetchWithRetry(): User {
    var delayMs = 1000L
    repeat(3) { attempt ->
        try {
            return withTimeout(5000) { api.getUser() }   // 5 秒超时
        } catch (e: Exception) {
            if (attempt == 2) throw e                    // 最后一次还失败，抛
            delay(delayMs)                               // 指数退避
            delayMs *= 2
        }
    }
    error("unreachable")
}
```
:::

::: l3
## L3 本质层：viewModelScope 为什么是 SupervisorJob + Main.immediate

`viewModelScope` 不是黑盒，它的定义就一行（简化）：

```kotlin
val ViewModel.viewModelScope: CoroutineScope
    get() = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
```

这两个组成部分，每一个都是深思熟虑的选择，拆开看：

**为什么是 `SupervisorJob` 而不是普通 Job？** 回到第 5、7 章：普通 Job 的规矩是"一个孩子失败，全家陪葬"。如果 viewModelScope 用普通 Job，那么 ViewModel 里**任何一个请求失败，整个 ViewModel 的所有协程都会被取消**——你刷新用户信息失败，连带着"观察数据库"的协程也死了，页面直接废掉。这显然不对：一个请求挂了，不该带崩整个 ViewModel。所以用 SupervisorJob——**孩子失败不株连，一个请求挂了，其他协程照跑。** 这是"隔离失败"在架构层面的落地。

**为什么是 `Dispatchers.Main.immediate` 而不是 `Main`？** 回到第 6 章：`Main` 是"无条件 post 到主线程消息队列尾部"，哪怕你已经在主线程，也要排一次队。`Main.immediate` 是"已经在主线程就直接执行，不排队"。ViewModel 的方法绝大多数本来就在主线程被调用（UI 层调过来的），用 `Main` 会白白多一次消息队列的往返（一个微小的延迟和开销）；用 `Main.immediate`，已在主线程就直接跑，省掉这次无意义的排队。**这是一个针对"ViewModel 通常在主线程被调用"这个现实的性能优化。**

所以 `viewModelScope = SupervisorJob + Main.immediate` 这行代码，浓缩了两个设计决策：**用 SupervisorJob 隔离失败（一个请求挂不崩全家），用 Main.immediate 省去已在主线程时的多余排队。** 看懂了这两个"为什么"，你就看懂了 Android 官方是怎么把协程原理落到框架设计里的——这不是随手写的，是第 5、6、7 章原理的直接应用。
:::

::: myth
**"ViewModel 里自己 new 一个 scope 更灵活。"**

有些开发者觉得 viewModelScope"不够灵活"，喜欢自己造：

```kotlin
// 自作聪明的写法
class MyViewModel : ViewModel() {
    private val myScope = CoroutineScope(Dispatchers.IO + Job())
    fun load() {
        myScope.launch { ... }
    }
}
```

问题在哪？**你绕开了框架的自动取消机制，亲手开了个泄漏入口。** viewModelScope 的价值不只是"给了你一个 scope"，而是它在 ViewModel 的 `onCleared()` 里会自动取消——ViewModel 销毁，所有协程自动陪葬。你自己 new 的 scope，框架不知道它的存在，`onCleared()` 时不会帮你取消。除非你**手动**在 `onCleared()` 里 `myScope.cancel()`，否则这些协程在 ViewModel 销毁后还在跑——泄漏。

更要命的是，自己造 scope 的人往往也忘了在 `onCleared` 里取消（毕竟"忘了取消"正是要框架来解决的问题）。结果就是：为了"灵活"，放弃了自动取消，又没手动补上，泄漏就这么发生了。

一句话：**viewModelScope 的"不灵活"恰恰是它的价值——它把取消和生命周期绑死，让你想忘都忘不了。** 真有特殊需求（比如需要一个不被 onCleared 取消的 scope），那也该是深思熟虑的例外，而不是"更灵活"的默认选择。
:::

::: interview
**开场问法**："ViewModel 里怎么管理协程？"

**追问链**（也是你的自检清单）：

1. viewModelScope 什么时候取消？——ViewModel 的 onCleared() 被调用时，里面所有协程自动取消。
2. 为什么它的 Job 是 SupervisorJob？——隔离失败：一个请求挂了不该带崩 ViewModel 里其他协程（比如观察数据库的）。
3. 页面销毁后，请求结果回来了会怎样？——不会怎样：Job 已取消，协程在挂起点抛 CancellationException，结果无处投递，不会更新到死掉的 UI。
4. Main.immediate 和 Main 的区别，viewModelScope 为什么用前者？——immediate 已在主线程就直接执行不排队；ViewModel 方法多在主线程被调，用 immediate 省去多余排队。
5. 自己 new scope 有什么风险？——绕开框架的自动取消，忘了在 onCleared 手动 cancel 就泄漏。

**两类回答的分水岭**：背书式回答会说"用 viewModelScope.launch 就行"——但第 2 问（为什么 SupervisorJob）和第 4 问（为什么 Main.immediate）是照妖镜，这两个"为什么"需要把前面章节的原理串起来才答得出。理解式回答的特征：能把 viewModelScope 拆成 SupervisorJob + Main.immediate 并讲清两个设计决策的由来，能解释"页面销毁后结果回来也不会出事"（因为 Job 已取消），并且警告"自己 new scope 会绕开自动取消"。能把这行源码背后的原理讲透的，说明真把前面章节融会贯通了。
:::

## 动手跑一下

亲手验证"viewModelScope 取消后结果无处投递"：下面这段模拟"页面 1 秒后销毁（取消 scope），但请求要 2 秒才返回"，观察请求完成后还会不会执行到"更新 UI"。把 `scope.cancel()` 注释掉，对比正常情况：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
fun main() = runBlocking {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    scope.launch {
        try {
            println("发起请求……")
            delay(2000)                       // 模拟 2 秒的慢请求
            println("请求回来了")
            println("更新 UI（这句会执行吗？）")
        } catch (e: CancellationException) {
            println("协程被取消，结果无处投递")
            throw e
        }
    }
    delay(1000)
    println("页面销毁，取消 scope")
    scope.cancel()
    delay(2000)
    println("程序结束")
}</code></pre>
</div>

---

**本章小结**：Android 用协程的核心是"挂对总管"——viewModelScope / lifecycleScope 跟组件同寿命，自动取消。标准范式三层：Repository 暴露 suspend/Flow，ViewModel 用 viewModelScope + stateIn 暴露 StateFlow，UI 用 repeatOnLifecycle 收集。viewModelScope = SupervisorJob（隔离失败）+ Main.immediate（省去多余排队），每个设计决策都是前面原理的应用。别自己 new scope——那是亲手开泄漏入口。下一章：异步代码怎么测、怎么查？测试、调试与性能。
