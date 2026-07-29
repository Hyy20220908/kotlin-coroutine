# 附录 B · 源码导航图

> 读源码的地图。协程源码庞大，但骨架就这几根。先看懂这张图，再钻进去不迷路。

## 核心抽象的关系

```
CoroutineContext（上下文：类型安全的异构 Map）
├── Job                    ← 生命周期（第 5 章）
│     └── SupervisorJob    ← 只改 childCancelled 策略位
├── ContinuationInterceptor ← 拦截恢复（第 14 章）
│     └── CoroutineDispatcher ← 调度器（第 6 章）
│           ├── Default / IO（共享 CoroutineScheduler 池）
│           └── Main（= Handler(Looper).post 封装）
├── CoroutineName          ← 名牌（调试）
└── CoroutineExceptionHandler ← 根级兜底（第 5、7 章）

Continuation（续体：执行状态，第 3 章）
└── 编译器 CPS 变换生成
    └── SuspendLambda（状态机：label + 局部变量字段）
        └── BaseContinuationImpl.resumeWith() → invokeSuspend()
```

## 一条执行主线（launch 之后发生了什么）

```
scope.launch { block }
  │
  ├─ 1. newCoroutineContext()   算上下文：父上下文 + 新 Job（建父子关系）
  │
  ├─ 2. StandaloneCoroutine()   造协程对象（同时是 Continuation 和 Job）
  │
  ├─ 3. start(DEFAULT, block)   启动
  │       └─ block.startCoroutineCancellable(coroutine)
  │
  └─ 4. dispatcher.dispatch()   交给调度器
          └─ 线程池取任务 → 线程执行 block
                └─ 遇挂起点 → 状态机存档 → 返回 COROUTINE_SUSPENDED → 线程释放
                └─ 条件满足 → 调度器恢复 → resumeWith → invokeSuspend(label 定位)
```

## 按主题找源码入口

| 想搞懂 | 看这些类 |
|---|---|
| 挂起/恢复 | `SuspendLambda`、`BaseContinuationImpl`、`DispatchedContinuation` |
| 调度 | `CoroutineDispatcher`、`CoroutineScheduler`（Default/IO 共享池）、`HandlerDispatcher`（Main） |
| Job 树 | `JobSupport`（父子引用、状态机、取消传播）、`SupervisorJobImpl` |
| 取消 | `JobSupport.cancel()`、`CancellationException`、`DispatchedTask` |
| Channel | `BufferedChannel`、`ConflatedBufferedChannel`（CSP 落地） |
| Flow | `SafeCollector`（emit 挂起）、`StateFlowImpl`（订阅者注册表 + 当前值） |
| 测试 | `TestCoroutineScheduler`（虚拟时钟）、`TestDispatcher` |

## 读源码的三条建议

1. **带着问题读，不要通读。** 协程源码几万行，通读必死。带着"cancel 到底做了什么"这种具体问题，顺着主线找答案。
2. **先懂机制再看实现。** 第 3 章的状态机、第 6 章的调度、第 5 章的 Job 树——先把正文讲的机制吃透，源码只是验证和细化。
3. **抓大放小。** 源码里大量是性能优化和边界处理，第一遍只看主干逻辑，细节用到再钻。
