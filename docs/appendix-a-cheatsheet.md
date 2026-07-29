# 附录 A · 速查表

> 一页对照，随用随查。这里是"了解即可"级内容的家——正文中讲透原理，这里只给结论和签名。

## 构建器

| 构建器 | 返回值 | 阻塞线程 | 异常时机 | 用途 |
|---|---|---|---|---|
| `launch` | `Job` | 否 | 立即向上传 | 发射后不管 |
| `async` | `Deferred<T>` | 否 | `await()` 时 | 并发取结果 |
| `runBlocking` | `T` | **是** | 立即 | 桥接（main/测试） |
| `runTest` | — | 虚拟时间 | 立即 | 单元测试 |
| `produce` | `ReceiveChannel` | 否 | 立即 | 建 Channel + 生产 |

## 调度器

| 调度器 | 线程池 | 适用 | 忌用 |
|---|---|---|---|
| `Dispatchers.Default` | CPU 核数 | 纯计算 | IO 等待 |
| `Dispatchers.IO` | 上限 64（共享池） | 网络/DB/文件 | 真阻塞（sleep/死循环） |
| `Dispatchers.Main` | 主线程 | UI 操作 | 耗时任务 |
| `Dispatchers.Unconfined` | 不指定 | 框架内部/测试 | 生产代码 |

## 作用域（Scope）

| Scope | 寿命 | 取消时机 | 用途 |
|---|---|---|---|
| `viewModelScope` | 随 ViewModel | `onCleared()` | ViewModel 任务 |
| `lifecycleScope` | 随页面 | `onDestroy()` | 页面任务 |
| `coroutineScope` | 随调用方 | 失败株连 | 一损俱损任务组 |
| `supervisorScope` | 随调用方 | 失败不株连 | 独立任务组 |
| `GlobalScope` | 随进程 | 永不自动 | ⚠️ 别用 |

## Flow 操作符速查

| 类别 | 操作符 | 作用 |
|---|---|---|
| 变换 | `map` / `filter` / `flatMapConcat` | 改值 / 过滤 / 拍平 |
| 背压 | `buffer` / `conflate` / `collectLatest` | 缓冲 / 留最新 / 新的作废旧的 |
| 线程 | `flowOn` | 只改上游线程 |
| 烤热 | `stateIn` / `shareIn` | 冷流转 StateFlow / SharedFlow |
| 终结 | `collect` / `first` / `toList` | 收集 / 取首个 / 收集成列表 |

## 取消三件套

| 工具 | 作用 | 场景 |
|---|---|---|
| `isActive` | 查标志位 | 循环里手动检查 |
| `ensureActive()` | 已取消则抛异常 | 循环开头一行 |
| `yield()` | 让出执行权 | 长循环响应取消 + 让线程 |

## 并发安全

| 工具 | 机制 | 适用 |
|---|---|---|
| `Mutex` | 挂起锁（不阻塞线程） | 复杂临界区 |
| `Atomic*` | CAS 无锁 | 简单计数/标志位 |
| 单线程收窄 | 串行天然安全 | 共享状态集中管理 |
