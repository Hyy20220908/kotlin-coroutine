# 协程知识体系 · 目录大纲 v1（待小贺确认锁定）

> 主线为问题驱动：每章的存在理由是回答一个真问题，不是覆盖一个知识点。
> 每章内部三层穿透（L1/L2/L3）+ 双栏目（误区解剖 / 面试视角），写法规范见 RULES.md。
> 「深度档」含义：**精读** = 三层全读；**掌握** = L1+L2，L3 选读；**通读** = L1+误区解剖，知道存在、用到再查。

## 阅读路径

| 读者 | 路径 |
|---|---|
| 小白 | 精读 1、2、3、4、6 → 掌握 5、7、10 → 通读 9、11、12 → 能独立写页面后回头补 8、13、14 |
| 在职提升（有协程基础） | 1-3 只读 L3 → 精读 4、5、6、7、9、10、12 → 掌握 8、11、13 → 选读 14 |
| 面试突击 | 全部章节的 L3 + 每章「面试视角」「误区解剖」；优先级：3 > 4 > 7 > 6 > 5 > 10 > 9 > 2 > 12 > 其余 |

---

## 第 1 章 为什么需要协程

- **回答的问题**：Android 异步编程到底难在哪？协程解决了什么、没解决什么？
- **L1 直觉**：主线程 = 餐厅唯一收银员。阻塞 = 收银员亲自去后厨炒菜（全队干等 = ANR）；回调 = 留电话等通知（单子一多，电话本乱成麻）。
- **L2 机制**：真实回调地狱代码（登录 → 拉用户信息 → 拉推荐流，Retrofit 三层嵌套）；线程方案的三笔账：创建/销毁成本、每线程约 1MB 栈内存、手写线程切换的心智负担。
- **L3 本质**：JVM 没有真异步——一切"异步 IO"最终都是线程池模拟（epoll/IOCP 被 JVM 封装在视野之外）。协程的价值不是"更快"，是把回调式异步拍平成顺序式异步。
- **误区解剖**："协程比线程快"——省的是内存与阻塞，不是 CPU。计算密集任务，协程一分不快。
- **面试视角**："协程和线程的区别？"→ 追问：为什么能开 10 万协程开不了 10 万线程 → 内存账具体怎么算 → 协程的调度发生在用户态还是内核态。
- **深度档**：精读（全书动机所在）。

## 第 2 章 第一个协程：正确的心智模型

- **回答的问题**：协程到底是什么？（不是线程，那是什么？）
- **L1 直觉**：协程 = 任务单 + 派单员 + 存档点。任务单（代码块）交给派单员（调度器）执行，干到存档点（挂起点）可以记下进度先干别的。
- **L2 机制**：三个构建器的行为对比——launch（点火不管）、async（要结果的点火）、runBlocking（堵门等结果）；Job/Deferred 句柄是用来"管"这个任务的。
- **L3 本质**：协程三要素 = Continuation（执行状态）+ CoroutineDispatcher（执行位置）+ Job（生命周期）。走一遍 launch 源码主线：新建协程对象 → start → 调度器 dispatch。
- **误区解剖**："launch 启动了一个线程"——launch 只是造了个任务对象扔进调度队列，线程是调度器复用的。
- **面试视角**："runBlocking 和 launch 的区别？"→ 追问：主线程里调 runBlocking 会发生什么 → 为什么直接 ANR → 什么场景才允许用（main 函数、单元测试）。
- **深度档**：精读。

## 第 3 章 挂起的本质（样板章）

- **回答的问题**：suspend 到底发生了什么？
- **L1 直觉**：挂起 = 存档，恢复 = 读档。线程阻塞是"人站在游戏机前不动"；挂起是"存档关机走人，机器给别人玩，下次读档接着来"。
- **L2 机制**：挂起函数的三种结局——真挂起（碰到挂起点）、直接返回（没碰到挂起点，与普通函数无异）、恢复后继续。核心事实：**suspend 不保证挂起**。
- **L3 本质**：CPS 变换——隐藏参数 Continuation、返回值变 Object 容纳 COROUTINE_SUSPENDED 哨兵；状态机——label 字段 + 局部变量提升为字段；"为什么 suspend 只能在协程里调"：第一条 Continuation 只有构建器造得出来。
- **误区解剖**："delay 就是 sleep 的协程版"——delay 挂起让出线程，sleep 抱着线程死等；一个释放资源，一个占着资源。
- **面试视角**："挂起和阻塞的区别？"→ 追问：挂起后线程干嘛去了 → 恢复时怎么知道从哪行继续 → 状态机存在哪 → suspend 编译后变成什么。
- **深度档**：精读（全书地基，第一个"啊哈时刻"）。

## 第 4 章 结构化并发：协程的灵魂

- **回答的问题**：凭什么说 Kotlin 协程是并发范式的一次升级？
- **L1 直觉**：公司组织树——部门（scope）裁撤，全员解散（子 Job 全取消），不留孤儿任务。GlobalScope = 外包黑工：公司倒闭了他还在跑。
- **L2 机制**：coroutineScope（等所有孩子，一个失败全树取消）vs supervisorScope（孩子失败不株连）；真实泄漏现场演示：页面销毁后仍在跑的网络请求。
- **L3 本质**：编程语言演进史视角——手动 free → GC，手动 close → try-with-resources，裸线程 → 结构化并发：**把易错的手动管理变成结构强制保证**。Job 树的父子引用结构。
- **误区解剖**："GlobalScope 方便，临时用用没事"——泄漏不分场景，坏习惯一旦养成就会在生产代码里复现。
- **面试视角**："什么是结构化并发？"→ 追问：它解决了什么问题 → 没有它的世界长什么样（RxJava 的 CompositeDisposable 手动登记）→ supervisorScope 破坏了什么、保留了什么。
- **深度档**：精读（Kotlin 协程区别于一切的特性）。

## 第 5 章 协程上下文与 Job 体系

- **回答的问题**：协程的"环境"是怎么组织、传递和覆盖的？
- **L1 直觉**：行李箱——协程出门带的包：Dispatchers（在哪跑）、Job（爹是谁）、CoroutineName（名牌）、CoroutineExceptionHandler（出事找谁）。
- **L2 机制**：`+` 合并与覆盖顺序；withContext 临时换上下文的作用域边界；Job 生命周期状态机（New → Active → Completing → Completed / Cancelling → Cancelled）；SupervisorJob 的真实效果。
- **L3 本质**：CoroutineContext 是类型安全的异构 Map（Key 机制）；对比 ThreadLocal 高明在哪——随协程结构化传递，而非绑死线程。SupervisorJob 不是另一种 Job，只是改了"孩子失败是否上报"的策略位。
- **误区解剖**："CoroutineExceptionHandler 装哪都一样"——装在非根 Job 层等于没装，这是面试重灾区。
- **面试视角**："SupervisorJob 和 Job 的区别？"→ 追问：异常在 Job 树里怎么传播 → CEH 为什么有时不生效 → withContext 会丢 Job 吗。
- **深度档**：掌握；面试突击档为精读。

## 第 6 章 调度器：协程在哪里跑

- **回答的问题**：协程代码最终落在哪个线程上，谁决定的？
- **L1 直觉**：派单员——任务单（协程）交给不同派单员：送去后厨（Default）、外卖站（IO）、前台（Main）。
- **L2 机制**：四个内置调度器的行为边界——Default（CPU 核数线程，算力活）、IO（弹性扩容，阻塞等待活）、Main（Android 主线程，UI 活）、Unconfined（不挑地方，别用）；withContext 切换有真实成本。
- **L3 本质**：Dispatchers.IO 的真相——与 Default 共享底层线程池 + 弹性配额的"任务窃取"设计，本质是用线程池模拟异步 IO。Dispatchers.Main = Handler(Looper).post 的封装："切回主线程"就是 post 一条消息。
- **误区解剖**："阻塞代码包一层 withContext(Dispatchers.IO) 就没事了"——真阻塞（死循环、native 锁）照样把 IO 池拖死，64 线程也有耗尽时。
- **面试视角**："Dispatchers.IO 和 Default 的区别？"→ 追问：IO 为什么能超过 64 个并发 → 阻塞任务全放 IO 是不是就没问题 → Main.immediate 和 Main 差在哪。
- **深度档**：精读。

## 第 7 章 取消与异常：协程的社会契约

- **回答的问题**：协程怎么"体面地死"？
- **L1 直觉**：取消 = 打招呼，不是砍头。裁员给交接时间（finally 清理），不是保安直接架出去；但员工得配合——埋头不听通知（从不挂起、从不检查）就永远走不了。
- **L2 机制**：cancel() 只置标志位 + 在下一个挂起点抛 CancellationException；isActive / ensureActive / yield 三件套；⚠️ 吞掉 CancellationException 的灾难现场；finally 里做挂起清理必须包 withContext(NonCancellable)。
- **L3 本质**：取消为什么设计成协作式——对照 Thread.stop() 被废弃的教训（强杀留下不一致状态）；异常传播两个方向（孩子失败上报父、父取消下传子）；CEH 只能接住"已到根仍未被处理"的异常。
- **误区解剖**："try-catch 包住整个 launch 就万事大吉"——包住的同时把取消也吞了，协程变僵尸：页面早没了，任务还在跑。
- **面试视角**："协程怎么取消？"→ 追问：cancel 后代码还在跑是为什么 → CPU 密集循环怎么支持取消 → CancellationException 为什么要特殊对待。
- **深度档**：精读（线上事故高发区）。

## 第 8 章 Channel：协程间的对话

- **回答的问题**：两个协程之间怎么安全地交接数据？
- **L1 直觉**：传送带——放件人（send）和取件人（receive），传送带长度有限，放满了放件人得等（挂起），不是硬塞。
- **L2 机制**：四种容量的行为分野——Rendezvous（手递手）/ Buffered（有缓冲）/ Conflated（只留最新）/ Unlimited（小心内存）；produce 构建器；fan-out 多消费者、fan-in 多生产者模式。
- **L3 本质**：CSP 模型溯源（Hoare 1978，与 Go channel 同源）；"不要通过共享内存来通信，要通过通信来共享内存"在 Kotlin 的落地形态；send 的挂起机制 = 无阻塞的阻塞队列。
- **误区解剖**："Channel 就是 Kotlin 版 BlockingQueue"——行为像，灵魂不同：满了挂起让线程走，不是抱着线程等。
- **面试视角**："Channel 和 Flow 怎么选？"→ 追问：什么场景 Channel 不可替代（多生产者多消费者、速率解耦、纯事件管道）→ 为什么官方现在主推 Flow。
- **深度档**：掌握。

## 第 9 章 Flow：异步数据流

- **回答的问题**：一连串异步产生的值，怎么优雅地处理、变换和汇聚？
- **L1 直觉**：自来水管——龙头不开（不 collect）水不流（冷流）；map/filter 是在水管中段加净水器和滤网。
- **L2 机制**：冷的本质——collect 一次执行一次，两个收集者各收各的；flowOn 只改上游（换水源地，不改龙头）；背压三件套：buffer（加蓄水池）/ conflate（只留最新）/ collectLatest（新的来了旧的加工作废）。
- **L3 本质**：**Flow 的背压是免费的**——emit 是挂起函数，下游没处理完上游就挂着，背压是挂起的自然推论，不是 Feature。对照 RxJava 的 push 模型为什么需要一堆 BackpressureStrategy。
- **误区解剖**："Flow 就是 Kotlin 版 RxJava"——世界观不同：RxJava 是回调 + 操作符，Flow 是挂起 + 操作符，背压设计是分水岭。
- **面试视角**："冷流和热流的区别？"→ 追问：为什么冷流天然没有背压问题 → flowOn 为什么只影响上游 → 同一个 Flow 两次 collect 会发生什么。
- **深度档**：掌握；面试突击档为精读。

## 第 10 章 StateFlow 与 SharedFlow：热流与 UI 状态

- **回答的问题**：UI 状态这种"永远有当前值、随时有人来看"的数据，该用什么装？
- **L1 直觉**：公告栏（StateFlow：永远贴着最新公告，任何时候来看都有）vs 大喇叭（SharedFlow：喊给在场的人听，迟到的听不到——除非开了回放 replay）。
- **L2 机制**：stateIn(scope, started, initial) 三个参数的真实含义（WhileSubscribed(5000) 的 5 秒是怎么来的）；UI 层 repeatOnLifecycle(STARTED) 的必要性；SharedFlow 的 replay / buffer / onBufferOverflow。
- **L3 本质**：StateFlow 取代 LiveData 的本质——生命周期无关的正确抽象：LiveData 是 Android 生命周期耦合的补丁，StateFlow 把"何时停止观察"的决定权还给订阅方。热流 = 订阅者注册表 + 广播。
- **误区解剖**："lifecycleScope.launch { flow.collect() } 收集页面数据没毛病"——页面退后台还在收，白耗电还可能把状态写崩，这就是 repeatOnLifecycle 存在的理由。
- **面试视角**："StateFlow 和 LiveData 的区别？"→ 追问：repeatOnLifecycle 解决什么问题 → 为什么 WhileSubscribed 默认 5000 → SharedFlow 做事件总线为什么会丢事件。
- **深度档**：精读（Android 读者天天要用）。

## 第 11 章 并发安全：协程世界里的共享状态

- **回答的问题**：多个协程改同一份数据，会出什么事、怎么防？
- **L1 直觉**：多人共改一本账——没有规矩（锁），账就对不上。
- **L2 机制**：现场复现：1000 个协程各自 counter++，结果不是 1000；三种修法对比：Mutex（挂起锁）、Atomic（CAS）、收窄到单线程调度器（账房只留一个人）。
- **L3 本质**：Mutex 的挂起实现 vs synchronized 的阻塞实现——等锁时线程是自由的；Mutex 为什么不可重入（挂起恢复后可能换了线程，可重入语义直接崩坏）。
- **误区解剖**："协程都在一个线程上跑就没有线程安全问题"——单线程多协程照样交错：每个挂起点都是潜在的切换点。
- **面试视角**："Mutex 和 synchronized 的区别？"→ 追问：Mutex 为什么不能重入 → 单线程下还会有竞态吗（会，挂起点交错）。
- **深度档**：掌握。

## 第 12 章 Android 实战：协程的正确打开方式

- **回答的问题**：在真实 App 架构里，协程各就各位长什么样？
- **L1 直觉**：viewModelScope / lifecycleScope = 跟组件同寿命的任务总管——组件死，任务陪葬，自动的。
- **L2 机制**：完整范式串讲：ViewModel 暴露 StateFlow + Repository suspend 函数 + UI repeatOnLifecycle 收集；Retrofit suspend、Room suspend/Flow、WorkManager CoroutineWorker；Loading-Content-Error 三态的 StateFlow 封装；超时与重试的实战写法。
- **L3 本质**：viewModelScope 源码 = SupervisorJob + Dispatchers.Main.immediate——为什么是 SupervisorJob（一个请求挂了不能带崩整个 ViewModel）；Main.immediate 的"已在主线程就不再排队"优化。
- **误区解剖**："ViewModel 里自己 new 一个 scope 更灵活"——绕开框架的自动取消，等于亲手开了个泄漏入口。
- **面试视角**："ViewModel 里怎么管理协程？"→ 追问：viewModelScope 什么时候取消（onCleared）→ 为什么它的 Job 是 SupervisorJob → 页面销毁后请求结果回来了会怎样（不会怎样：Job 已取消，结果无处投递）。
- **深度档**：精读（Android 读者的主战场）。

## 第 13 章 测试、调试与性能

- **回答的问题**：异步代码怎么测、怎么查、怎么才算"没问题"？
- **L1 直觉**：给异步代码拍 X 光——虚拟时间让 delay 瞬间过完，DebugProbes 让协程堆栈现形。
- **L2 机制**：runTest + TestDispatcher；StandardTestDispatcher（手动推进）vs UnconfinedTestDispatcher（立即执行）的选择；advanceTimeBy / runCurrent；CoroutineName 命名、DebugProbes dump、协程堆栈怎么读。
- **L3 本质**：虚拟时间的原理——TestDispatcher 把 delay 变成队列里的定时任务，"时间"由测试手动拨。这件事能成立，恰恰因为协程把调度抽象了出来：时间不再绑死系统时钟。
- **误区解剖**："测试里用 runBlocking 也一样"——delay 真等、并发时序不可控，测了个寂寞。
- **面试视角**："协程怎么写单元测试？"→ 追问：delay 在测试里怎么办 → runTest 和 runBlocking 的区别 → Turbine 是干嘛的。
- **深度档**：通读；在职提升档为掌握。

## 第 14 章 高级专题（选读）

- **回答的问题**：地基打完后，那些"用得少但拉开差距"的进阶件。
- **专题构成**：
  1. CoroutineStart 四模式的行为分野与真实用途（DEFAULT / LAZY / ATOMIC / UNDISPATCHED）；
  2. select 复用——多路竞速：两个缓存源谁快用谁；
  3. 超时 / 重试 / 降级组合拳（withTimeout + 指数退避 retry 的完整实现）；
  4. CoroutineInterceptor——拦截续传做日志与埋点，顺便看懂"调度器其实是拦截器的一种"。
- **误区解剖**："CoroutineStart 随便选个默认就行"——LAZY 不 start 永远不跑；ATOMIC 存在不可取消窗口。
- **面试视角**："CoroutineStart 有几种？"→ 追问：UNDISPATCHED 和 Dispatchers.Unconfined 是一回事吗（不是）。
- **深度档**：通读/选读。

---

## 附录

- **A. 速查表**：构建器 / 调度器 / 作用域 / 常用操作符一页对照——"了解即可"级内容的家（见 RULES.md §4：不进正文）。
- **B. 源码导航图**：Job / Continuation / CoroutineDispatcher / CoroutineScope 关键类关系一张图。
- **C. 版本变迁**：Channel 演化史、Flow 稳定化、结构化并发确立——理解"为什么是现在这个样子"。
