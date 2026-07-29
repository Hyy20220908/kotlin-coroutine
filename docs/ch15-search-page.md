# 第 15 章 综合实战：一个搜索页的诞生

> **本章回答的问题**：把前面所有章节的原理，串成一个能跑、能扛事、能讲给面试官听的完整功能。

前面十四章是"零件"，这一章是"整机"。我们做一个真实的功能——**搜索页**：用户输入关键词，实时展示搜索结果。听起来简单，但它要同时处理：输入防抖、并发请求、缓存、超时、取消、状态管理、错误处理。这一个页面，用到了前面至少八章的知识。做完它，你就有了"把协程原理变成生产力"的完整闭环，也有了面试里"讲一个并发场景"的现成弹药。

::: l1
## L1 直觉层：一个搜索页要闯多少关

先别看代码，想想一个"好用"的搜索页要闯过多少关：

1. **输入防抖关**：用户打字"Kotlin"，你不能 K、Ko、Kot……每敲一个字母就发一次请求——服务器会被你打爆，用户流量会被你烧光。得等用户"停手"了再发。
2. **并发关**：搜索结果可能来自多个源（本地缓存 + 网络），得同时去问，谁快用谁，或者合并结果。
3. **取消关**：用户输入"Kotlin"发到一半，又改输入"Java"，那个"Kotlin"的请求必须立刻作废——不能让它回来覆盖新结果。
4. **超时关**：网络卡死时不能无限等，得有个"再等就不礼貌了"的底线。
5. **状态关**：页面要显示"加载中 / 成功 / 失败 / 空结果"四种状态，还得在转屏后不丢。
6. **错误关**：网络失败、解析失败、服务器 500，都得体面地告诉用户，而不是闪退。

这六关，每一关对应前面一章或几章的原理。这一章就是看你有没有真懂——**能不能把原理变成闯过这六关的武器。**
:::

::: l2
## L2 机制层：分层拆解，每层一个决策

我们把搜索页拆成三层：UI 层（收集状态）、ViewModel 层（业务逻辑）、数据层（请求与缓存）。每一层的关键决策，我都标注它用的是哪章的原理。

**数据层：带缓存的搜索仓库**

```kotlin
class SearchRepository(
    private val api: SearchApi,
    private val cache: SearchCache,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO
) {
    // 挂起函数：搜索（优先缓存，缓存没有再走网络）
    // 用第 3 章：suspend 函数；用第 6 章：withContext 切到 IO
    suspend fun search(query: String): List<SearchResult> = withContext(ioDispatcher) {
        // 先查缓存（第 11 章：缓存读写要并发安全，用 Mutex 或 Atomic）
        cache.get(query)?.let { return@withContext it }

        // 缓存没有，走网络（第 12 章：超时 + 重试）
        val results = withTimeout(5000) {           // 第 12 章：超时
            retry(times = 2, initialDelay = 500) {  // 第 12 章：指数退避重试（实现见 ch12）
                api.search(query)
            }
        }
        cache.put(query, results)                   // 写缓存
        results
    }
}
```

**ViewModel 层：状态机 + 取消**

```kotlin
class SearchViewModel(private val repo: SearchRepository) : ViewModel() {
    private val _uiState = MutableStateFlow<SearchUiState>(SearchUiState.Idle)
    val uiState: StateFlow<SearchUiState> = _uiState.asStateFlow()

    private var searchJob: Job? = null   // 第 5 章：Job 句柄，用来取消

    fun onQueryChange(query: String) {
        // 第 7 章：取消上一个未完成的搜索（用户改输入了）
        searchJob?.cancel()

        if (query.isBlank()) {
            _uiState.value = SearchUiState.Idle
            return
        }

        // 第 12 章：viewModelScope（SupervisorJob + Main.immediate）
        searchJob = viewModelScope.launch {
            _uiState.value = SearchUiState.Loading
            try {
                // 第 9 章：debounce 防抖（在 Flow 层做，见下文）
                val results = repo.search(query)
                _uiState.value = if (results.isEmpty()) {
                    SearchUiState.Empty
                } else {
                    SearchUiState.Success(results)
                }
            } catch (e: CancellationException) {
                throw e   // 第 7 章铁律：取消必须重新抛
            } catch (e: Exception) {
                _uiState.value = SearchUiState.Error(e.message ?: "搜索失败")
            }
        }
    }
}

// UI 状态的四种形态（第 10 章：状态用 StateFlow）
sealed interface SearchUiState {
    object Idle : SearchUiState
    object Loading : SearchUiState
    data class Success(val results: List<SearchResult>) : SearchUiState
    object Empty : SearchUiState
    data class Error(val message: String) : SearchUiState
}
```

**UI 层：防抖 + 收集**

```kotlin
// 在 Fragment/Activity 里
lifecycleScope.launch {
    repeatOnLifecycle(Lifecycle.State.STARTED) {   // 第 10 章：可见才收集
        // 第 9 章：把 EditText 的文本变化变成 Flow，加防抖
        searchEditText.textChanges()               // 自定义扩展：文本变化 → Flow
            .debounce(300)                         // 第 9 章：300ms 内不再输入才发
            .onEach { query -> viewModel.onQueryChange(query) }
            .collect()
    }
}

// textChanges() 的简单实现（callbackFlow 把回调转成 Flow）
fun EditText.textChanges(): Flow<String> = callbackFlow {
    val watcher = object : TextWatcher {
        override fun afterTextChanged(s: Editable?) {
            trySend(s.toString())   // 文本变化 → 发进 Flow
        }
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
    }
    addTextChangedListener(watcher)
    awaitClose { removeTextChangedListener(watcher) }   // Flow 关闭时移除监听
}

lifecycleScope.launch {
    repeatOnLifecycle(Lifecycle.State.STARTED) {
        viewModel.uiState.collect { state ->       // 第 10 章：收集状态
            when (state) {
                is SearchUiState.Idle -> showIdle()
                is SearchUiState.Loading -> showLoading()
                is SearchUiState.Success -> showResults(state.results)
                is SearchUiState.Empty -> showEmpty()
                is SearchUiState.Error -> showError(state.message)
            }
        }
    }
}
```

**三层架构与数据流，一张图看全：**

<svg viewBox="0 0 800 480" xmlns="http://www.w3.org/2000/svg" style="max-width: 100%; height: auto; background: var(--vp-c-bg-soft); border-radius: 8px; padding: 16px;">
  <defs>
    <marker id="arrowhead15" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto">
      <polygon points="0 0, 10 3, 0 6" fill="var(--vp-c-text-2)" />
    </marker>
  </defs>
  
  <text x="400" y="30" text-anchor="middle" font-size="16" font-weight="600" fill="var(--vp-c-text-1)">搜索页三层架构与数据流</text>
  
  <!-- UI 层 -->
  <rect x="80" y="60" width="640" height="100" rx="8" fill="#10b981" opacity="0.15" stroke="#10b981" stroke-width="2"/>
  <text x="400" y="85" text-anchor="middle" font-size="14" font-weight="600" fill="var(--vp-c-text-1)">UI 层 (Activity/Fragment)</text>
  <text x="200" y="110" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">EditText 文本变化</text>
  <text x="200" y="128" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">↓ debounce(300)</text>
  <text x="600" y="110" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">repeatOnLifecycle 收集</text>
  <text x="600" y="128" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">渲染 Idle/Loading/Success/Error</text>
  
  <!-- ViewModel 层 -->
  <rect x="80" y="200" width="640" height="100" rx="8" fill="#f59e0b" opacity="0.15" stroke="#f59e0b" stroke-width="2"/>
  <text x="400" y="225" text-anchor="middle" font-size="14" font-weight="600" fill="var(--vp-c-text-1)">ViewModel 层</text>
  <text x="200" y="250" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">onQueryChange(query)</text>
  <text x="200" y="268" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">searchJob?.cancel() 取消旧请求</text>
  <text x="600" y="250" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">MutableStateFlow&lt;UiState&gt;</text>
  <text x="600" y="268" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">viewModelScope.launch</text>
  
  <!-- 数据层 -->
  <rect x="80" y="340" width="640" height="100" rx="8" fill="#8b5cf6" opacity="0.15" stroke="#8b5cf6" stroke-width="2"/>
  <text x="400" y="365" text-anchor="middle" font-size="14" font-weight="600" fill="var(--vp-c-text-1)">数据层 (Repository)</text>
  <text x="200" y="390" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">缓存 (Mutex 保护)</text>
  <text x="200" y="408" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">cache.get(query)</text>
  <text x="600" y="390" text-anchor="middle" font-size="11" fill="var(--vp-c-text-2)">网络 (withTimeout + retry)</text>
  <text x="600" y="408" text-anchor="middle" font-size="10" fill="var(--vp-c-text-3)">api.search(query)</text>
  
  <!-- 数据流箭头：UI → ViewModel -->
  <line x1="200" y1="160" x2="200" y2="200" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead15)"/>
  <text x="220" y="180" text-anchor="start" font-size="10" fill="var(--vp-c-text-2)">用户输入</text>
  
  <!-- 数据流箭头：ViewModel → 数据层 -->
  <line x1="200" y1="300" x2="200" y2="340" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead15)"/>
  <text x="220" y="320" text-anchor="start" font-size="10" fill="var(--vp-c-text-2)">repo.search()</text>
  
  <!-- 数据流箭头：数据层 → ViewModel -->
  <line x1="600" y1="340" x2="600" y2="300" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead15)"/>
  <text x="620" y="320" text-anchor="start" font-size="10" fill="var(--vp-c-text-2)">返回结果</text>
  
  <!-- 数据流箭头：ViewModel → UI -->
  <line x1="600" y1="200" x2="600" y2="160" stroke="var(--vp-c-text-2)" stroke-width="2" marker-end="url(#arrowhead15)"/>
  <text x="620" y="180" text-anchor="start" font-size="10" fill="var(--vp-c-text-2)">StateFlow 状态</text>
  
  <!-- 取消箭头 -->
  <line x1="400" y1="250" x2="400" y2="250" stroke="#ef4444" stroke-width="2" stroke-dasharray="4,4"/>
  <text x="400" y="290" text-anchor="middle" font-size="10" fill="#ef4444" font-weight="600">用户改输入 → searchJob?.cancel() → 旧请求在挂起点抛 CancellationException</text>
</svg>

**这六关是怎么闯过的，一张表对照：**

| 关卡 | 用的原理 | 在哪章 |
|---|---|---|
| 输入防抖 | `debounce(300)` | 第 9 章 Flow |
| 并发请求 | `viewModelScope.launch` + 缓存/网络分层 | 第 2、12 章 |
| 取消旧请求 | `searchJob?.cancel()` + `CancellationException` 重抛 | 第 7 章 |
| 超时 | `withTimeout(5000)` | 第 12 章 |
| 状态管理 | `StateFlow` + `sealed interface` 四态 | 第 10 章 |
| 错误处理 | `try-catch` + 区分取消与错误 | 第 7 章 |
| 缓存并发安全 | `Mutex` / `Atomic` | 第 11 章 |
| 切线程 | `withContext(Dispatchers.IO)` | 第 6 章 |
:::

::: l3
## L3 本质层：为什么这样分层，而不是那样

这一节不讲新 API，讲**架构决策背后的"为什么"**——这是面试里拉开档次的地方，也是你未来设计自己功能时的思考框架。

**为什么防抖放在 Flow 层（`debounce`），而不是 ViewModel 里手动 delay？**

手动 delay 的写法是：ViewModel 里 `launch { delay(300); search() }`。问题是——用户继续输入时，你得手动取消上一个 delay 的协程，再起一个新的。这正是我们已经在 `onQueryChange` 里做的 `searchJob?.cancel()`。但 `debounce` 把这个"取消旧的、启动新的"逻辑**声明式**地表达出来了：它内部就是"新值来了，取消上一个定时器，重新计时"。**把命令式的"取消+重启"变成声明式的"防抖"，代码意图更清晰，出错的可能更小。** 这是第 9 章"Flow 是声明式数据流"的实战体现。

**为什么取消用 `searchJob?.cancel()`，而不是 `viewModelScope.cancel()`？**

`viewModelScope.cancel()` 会把 ViewModel 里**所有**协程都取消——包括那个"观察数据库"的、那个"上报埋点"的。用户改个搜索词，把整个 ViewModel 的任务全杀了，显然不对。所以只取消"上一次搜索"这一个 Job（`searchJob`），其他的不动。**这是第 5 章"Job 是句柄"的精准应用：你要取消哪个任务，就握哪个任务的 Job，而不是把整个作用域炸了。**

**为什么 `searchJob?.cancel()` 后，旧请求不会回来覆盖新结果？**

这是最容易出 bug 的地方，也是最能体现你懂不懂取消的地方。链条是这样的：`searchJob.cancel()` → 旧协程在 `repo.search()` 的挂起点（比如 `api.search` 的网络等待）抛 `CancellationException` → 协程在挂起点终止，**永远不会执行到 `_uiState.value = Success(...)`** → 旧结果无处投递。同时新协程启动，新的 `searchJob` 接管。**取消不是"忽略旧结果"，是"让旧协程根本没机会产生结果"。** 这就是第 7 章"取消在挂起点抛异常"的实战威力。

**为什么缓存要用 Mutex 而不是直接 `HashMap`？**

因为多个协程可能同时读写缓存（用户快速输入多个关键词，多个搜索协程并发）。`HashMap` 不是线程安全的，并发读写会丢数据甚至崩溃（第 11 章）。用 `Mutex.withLock { }` 包住缓存的读写，或者直接用 `ConcurrentHashMap`，才能保证并发安全。**这是第 11 章"挂起点即切换点"的落地：缓存的"读-改-写"之间如果有挂起点，就必须加锁。**

**为什么 `search` 是 suspend 函数而不是返回 Flow？**

因为"搜索"是**一次性操作**（发一次请求，拿一次结果），不是"持续观察"（像数据库监听那样有源源不断的值）。一次性操作用 suspend 函数，持续观察用 Flow——这是第 9 章"冷流"和第 12 章"Repository 分层"的分工。如果把一次性操作也包成 Flow，会引入不必要的复杂度（你得 collect、得处理冷流的多次执行）。**用对抽象，比用高级抽象更重要。**
:::

::: myth
**"搜索页嘛，debounce + 发个请求就行了，哪要这么多讲究。"**

这句话的潜台词是："能跑就行，那些取消、超时、状态管理都是过度设计。"——这是把"能跑"和"能扛事"混为一谈。

拆穿它看三个真实场景：

1. **用户快速输入"Kotlin"又改成"Java"**：没有 `searchJob?.cancel()`，"Kotlin"的请求回来后覆盖了"Java"的结果——用户看到的是旧关键词的结果。这不是"能跑"，是 bug。
2. **弱网环境**：没有 `withTimeout`，请求卡死 30 秒，页面一直转圈，用户以为 App 崩了。这不是"能跑"，是体验灾难。
3. **转屏**：没有 `StateFlow` + `viewModelScope`，转屏后状态丢失，用户重新输入。这不是"能跑"，是返工。

"能跑"是 demo 的标准，"能扛事"是生产的标准。这一章的每一个"讲究"，都对应一个真实的线上场景。**砍掉这些"讲究"省下的开发时间，会十倍地还给线上事故。**
:::

::: interview
**开场问法**："讲一个你处理过的并发场景。"（或"设计一个搜索页，要考虑什么？"）

**追问链**（也是你的自检清单）：

1. 用户快速改输入，旧请求怎么处理？——`searchJob?.cancel()` 取消旧协程，它在挂起点抛 CancellationException，旧结果无处投递。
2. 防抖怎么实现的？——Flow 的 `debounce(300)`，声明式地"新值来取消旧定时器"。
3. 为什么用 StateFlow 不用 LiveData？——StateFlow 是生命周期无关的通用抽象，配合 repeatOnLifecycle 把"何时停止观察"的决定权还给订阅方（第 10 章）。
4. 缓存为什么要加锁？——多个搜索协程并发读写缓存，HashMap 非线程安全，要 Mutex 或 ConcurrentHashMap（第 11 章）。
5. 如果要求"搜索结果显示中，用户继续输入时不消失旧结果，只在顶部加个加载条"，怎么改？——把 Loading 从"替换整个状态"改成"叠加在现有结果上"（`sealed interface` 加一个 `LoadingMore` 态，或在 Success 里加 `isRefreshing` 字段）。

**两类回答的分水岭**：背书式回答会说"用 debounce 防抖，然后发请求更新 UI"——但第 1 问（旧请求处理）和第 4 问（缓存加锁）是照妖镜，没真做过的人答不出"取消让旧结果无处投递"和"缓存并发安全"。理解式回答的特征：能把六关（防抖/并发/取消/超时/状态/错误）讲成一个完整的决策链，每关都能说出"为什么这么设计"而不是"这么写能跑"，还能应对第 5 问这种变体（考察你是否真理解了状态设计，而不是背了一个模板）。能把"取消不是忽略旧结果，是让旧协程没机会产生结果"讲出来的，直接封顶。
:::

## 动手跑一下

下面这段是一个**可运行的简化版搜索页逻辑**（用模拟数据代替真实网络），包含防抖、取消、状态管理。试着快速改变 `query` 的值（模拟用户快速输入），观察旧搜索是不是被取消了、只有最后一次搜索真正执行：

<div class="kotlin-playground">
<pre><code class="kotlin">import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
// 模拟网络请求
suspend fun fakeSearch(q: String): List&lt;String&gt; {
    delay(1000)   // 模拟网络耗时
    return listOf(q + " 结果1", q + " 结果2")
}
fun main() = runBlocking {
    var searchJob: Job? = null
    // 模拟用户快速输入：K -> Ko -> Kot -> Kotlin
    val inputs = listOf("K", "Ko", "Kot", "Kotlin")
    inputs.forEach { query ->
        searchJob?.cancel()   // 取消上一次搜索
        searchJob = launch {
            try {
                println("开始搜索: " + query)
                val results = fakeSearch(query)
                println("展示结果: " + results)
            } catch (e: CancellationException) {
                println("搜索 " + query + " 被取消")
                throw e
            }
        }
        delay(200)   // 模拟用户每 200ms 敲一个字母
    }
    searchJob?.join()   // 等最后一次搜索完成
    println("结束")
}</code></pre>
</div>

---

**本章小结**：一个搜索页，串起了防抖（Flow）、并发（launch）、取消（Job + CancellationException）、超时（withTimeout）、状态（StateFlow）、错误处理（try-catch 分取消与错误）、缓存并发安全（Mutex）、线程切换（withContext）。每一关的设计决策，都能追溯到前面章节的原理。**这就是"懂原理"和"会干活"的分水岭——你能把每个决策的"为什么"讲清楚，而不是背一个"能跑的模板"。** 到这里，你已经拥有了完整的协程知识体系和一套能讲给面试官听的实战案例。
