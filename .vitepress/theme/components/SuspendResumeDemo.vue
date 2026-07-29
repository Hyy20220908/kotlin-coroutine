<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'

type Pos = 'queue' | 't1' | 'heap' | 't2' | 'gone'
type AlarmState = 'none' | 'set' | 'ringing' | 'done'
type SmState = 'running' | 'suspended' | 'resumed'

interface Step {
  codeLine: number
  pos: Pos
  t1BusyWithB: boolean
  smLabel: number
  smState: SmState
  alarm: AlarmState
  note: string
}

const codeLines = [
  '<span class="kw">launch</span> {',
  '&nbsp;&nbsp;&nbsp;&nbsp;<span class="fn">println</span>(<span class="str">"开始"</span>)',
  '&nbsp;&nbsp;&nbsp;&nbsp;<span class="fn">delay</span>(1000)  <span class="cm">// ← 挂起点</span>',
  '&nbsp;&nbsp;&nbsp;&nbsp;<span class="fn">println</span>(<span class="str">"恢复"</span>)',
  '}',
]

const steps: Step[] = [
  { codeLine: 0, pos: 'queue', t1BusyWithB: false, smLabel: 0, smState: 'running', alarm: 'none',
    note: 'launch 发射协程：协程 A 和它的状态机一起诞生（label = 0），在就绪队列里等调度器翻牌。' },
  { codeLine: 1, pos: 't1', t1BusyWithB: false, smLabel: 0, smState: 'running', alarm: 'none',
    note: '调度器把 A 派给线程 1，开始执行函数体。此刻和普通函数调用没有任何区别。' },
  { codeLine: 2, pos: 't1', t1BusyWithB: false, smLabel: 0, smState: 'running', alarm: 'none',
    note: '执行到 delay(1000)——真挂起点。接下来发生三个动作：存档、登记闹钟、放手。注意，没有一个动作叫"等待"。' },
  { codeLine: 2, pos: 't1', t1BusyWithB: false, smLabel: 1, smState: 'suspended', alarm: 'set',
    note: '存档完成：label 写成 1（"恢复时从挂起点 1 继续"），局部变量收进状态机。闹钟登记完毕：1 秒后叫醒我。' },
  { codeLine: 2, pos: 'heap', t1BusyWithB: false, smLabel: 1, smState: 'suspended', alarm: 'set',
    note: '放手：函数返回 COROUTINE_SUSPENDED 哨兵，协程 A 离开线程 1，只剩状态机躺在堆里。线程 1 自由了——没有任何线程在等这 1 秒。' },
  { codeLine: 2, pos: 'heap', t1BusyWithB: true, smLabel: 1, smState: 'suspended', alarm: 'set',
    note: '线程 1 转头执行别的协程。一个线程能服务成千上万个协程，秘密就在这——等待的是闹钟，不是线程。' },
  { codeLine: 2, pos: 'heap', t1BusyWithB: true, smLabel: 1, smState: 'suspended', alarm: 'ringing',
    note: '1 秒到，闹钟响。调度器收到通知，把 A 的存档重新扔回就绪队列，等一个空闲线程来领。' },
  { codeLine: 3, pos: 't2', t1BusyWithB: true, smLabel: 1, smState: 'resumed', alarm: 'done',
    note: '读档：A 在线程 2 上恢复——换了线程，这是多线程调度器上的常态。label = 1 告诉它从 delay 的下一行继续。' },
  { codeLine: 4, pos: 'gone', t1BusyWithB: true, smLabel: 1, smState: 'resumed', alarm: 'done',
    note: '执行完毕，协程结束。全程没有任何一个线程被阻塞过哪怕 1 毫秒——这就是挂起。' },
]

const current = ref(0)
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | null = null

const step = computed(() => steps[current.value])

function stopTimer() {
  if (timer !== null) clearInterval(timer)
  timer = null
  playing.value = false
}

function togglePlay() {
  if (playing.value) { stopTimer(); return }
  if (current.value >= steps.length - 1) current.value = 0
  playing.value = true
  timer = setInterval(() => {
    if (current.value >= steps.length - 1) stopTimer()
    else current.value++
  }, 2800)
}

function next() { stopTimer(); if (current.value < steps.length - 1) current.value++ }
function prev() { stopTimer(); if (current.value > 0) current.value-- }
function reset() { stopTimer(); current.value = 0 }
onUnmounted(stopTimer)

const posStyles: Record<Pos, { left: string; top: string; opacity: number; scale: number }> = {
  queue: { left: '4%',  top: '206px', opacity: 1, scale: 1 },
  t1:    { left: '40%', top: '182px', opacity: 1, scale: 1 },
  heap:  { left: '72%', top: '124px', opacity: 1, scale: 1 },
  t2:    { left: '47%', top: '256px', opacity: 1, scale: 1 },
  gone:  { left: '47%', top: '256px', opacity: 0, scale: 0.4 },
}

const coroutineStyle = computed(() => {
  const p = posStyles[step.value.pos]
  return { left: p.left, top: p.top, opacity: p.opacity, transform: `scale(${p.scale})` }
})

const smStateText = computed(() => ({
  running: '运行中',
  suspended: '已挂起（存档）',
  resumed: '读档恢复',
}[step.value.smState]))

const alarmText = computed(() => ({
  none: '未登记',
  set: '倒计时中……',
  ringing: '时间到！唤醒协程',
  done: '已触发',
}[step.value.alarm]))

const lane1Text = computed(() => {
  if (step.value.pos === 't1') return '执行协程 A'
  if (step.value.t1BusyWithB) return '执行协程 B'
  return '空闲'
})
const lane2Text = computed(() => step.value.pos === 't2' ? '执行协程 A' : '空闲')
</script>

<template>
  <div class="srd">
    <div class="stage">
      <!-- 代码卡 -->
      <div class="card code-card">
        <div class="card-title">协程 A 的代码</div>
        <div
          v-for="(line, i) in codeLines"
          :key="i"
          class="code-line"
          :class="{ active: i === step.codeLine }"
        ><span class="ln">{{ i + 1 }}</span><span class="code" v-html="line"></span></div>
      </div>

      <!-- 状态机卡 -->
      <div class="card sm-card" :class="step.smState">
        <div class="card-title">状态机（堆上）</div>
        <div class="sm-row">
          <span class="sm-key">label</span>
          <Transition name="flip" mode="out-in">
            <span :key="step.smLabel" class="sm-label">{{ step.smLabel }}</span>
          </Transition>
        </div>
        <div class="sm-state">{{ smStateText }}</div>
      </div>

      <!-- 就绪队列 -->
      <div class="slot queue-slot" :class="{ occupied: step.pos === 'queue' }">
        <span class="slot-name">就绪队列</span>
      </div>

      <!-- 线程车道 -->
      <div class="slot lane" :class="{ busy: step.pos === 't1' || step.t1BusyWithB }">
        <span class="slot-name">线程 1</span>
        <span class="slot-state">{{ lane1Text }}</span>
      </div>
      <div class="slot lane lane2" :class="{ busy: step.pos === 't2' }">
        <span class="slot-name">线程 2</span>
        <span class="slot-state">{{ lane2Text }}</span>
      </div>

      <!-- 闹钟卡 -->
      <div class="card alarm-card" :class="step.alarm">
        <div class="card-title">⏰ 闹钟（delay 1000ms）</div>
        <div class="alarm-bar"><div class="alarm-fill"></div></div>
        <div class="alarm-state">{{ alarmText }}</div>
      </div>

      <!-- 协程 B（占位演示） -->
      <Transition name="fade">
        <div v-show="step.t1BusyWithB" class="coroutine-b">协程 B</div>
      </Transition>

      <!-- 协程 A -->
      <div class="coroutine-a" :style="coroutineStyle">协程 A</div>
    </div>

    <div class="controls">
      <button class="btn" @click="prev" :disabled="current === 0" title="上一步">‹</button>
      <button class="btn play" @click="togglePlay">{{ playing ? '⏸ 暂停' : '▶ 播放' }}</button>
      <button class="btn" @click="next" :disabled="current === steps.length - 1" title="下一步">›</button>
      <button class="btn" @click="reset" title="重置">↺</button>
      <div class="dots">
        <span
          v-for="(s, i) in steps"
          :key="i"
          class="dot"
          :class="{ on: i === current }"
          @click="stopTimer(); current = i"
        ></span>
      </div>
      <span class="counter">{{ current + 1 }} / {{ steps.length }}</span>
    </div>

    <div class="note">
      <Transition name="flip" mode="out-in">
        <p :key="current">{{ step.note }}</p>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.srd {
  margin: 20px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
  overflow: hidden;
}

.stage {
  position: relative;
  height: 320px;
  min-width: 660px;
  margin: 12px;
}

/* ---------- 卡片通用 ---------- */
.card {
  position: absolute;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  padding: 10px 12px;
  font-size: 13px;
  transition: border-color .4s, box-shadow .4s;
}
.card-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  margin-bottom: 8px;
}

/* ---------- 代码卡 ---------- */
.code-card { left: 0; top: 0; width: 33%; }
.code-line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 6px;
  border-radius: 6px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  line-height: 1.7;
  color: var(--vp-c-text-1);
  transition: background .3s;
}
.code-line.active {
  background: rgba(16, 185, 129, .14);
  box-shadow: inset 2px 0 0 #10b981;
}
.code-line .ln { width: 14px; text-align: right; color: var(--vp-c-text-3); user-select: none; }
.code-line :deep(.kw) { color: #8b5cf6; font-weight: 600; }
.code-line :deep(.fn) { color: #0ea5e9; }
.code-line :deep(.str) { color: #16a34a; }
.code-line :deep(.cm) { color: var(--vp-c-text-3); }

/* ---------- 状态机卡 ---------- */
.sm-card { right: 0; top: 0; width: 33%; border-color: rgba(139, 92, 246, .45); }
.sm-card.suspended { box-shadow: 0 0 0 3px rgba(139, 92, 246, .18); }
.sm-card.resumed { box-shadow: 0 0 0 3px rgba(16, 185, 129, .18); }
.sm-row { display: flex; align-items: center; gap: 8px; }
.sm-key {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  color: #8b5cf6;
  font-weight: 600;
}
.sm-label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  border-radius: 6px;
  background: rgba(139, 92, 246, .14);
  color: #8b5cf6;
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
  font-size: 15px;
}
.sm-state { margin-top: 8px; font-size: 12px; color: var(--vp-c-text-2); }
.sm-card.suspended .sm-state { color: #d97706; font-weight: 600; }
.sm-card.resumed .sm-state { color: #059669; font-weight: 600; }

/* ---------- 槽位（队列/车道） ---------- */
.slot {
  position: absolute;
  border: 1.5px dashed var(--vp-c-divider);
  border-radius: 10px;
  display: flex;
  align-items: center;
  padding: 0 12px;
  gap: 10px;
  font-size: 12px;
  color: var(--vp-c-text-2);
  transition: border-color .4s, background .4s;
}
.slot-name { font-weight: 600; }
.slot-state { color: var(--vp-c-text-3); }
.slot.busy { border-style: solid; border-color: rgba(16, 185, 129, .5); background: rgba(16, 185, 129, .06); }
.slot.busy .slot-state { color: #059669; font-weight: 600; }
.queue-slot { left: 0; top: 196px; width: 33%; height: 56px; }
.queue-slot.occupied { border-style: solid; border-color: rgba(16, 185, 129, .5); }
.lane { left: 37%; top: 174px; width: 26%; height: 52px; }
.lane2 { top: 248px; }

/* ---------- 闹钟卡 ---------- */
.alarm-card { right: 0; top: 190px; width: 33%; height: 76px; opacity: .55; transition: opacity .4s, box-shadow .4s; }
.alarm-card.set, .alarm-card.ringing, .alarm-card.done { opacity: 1; }
.alarm-bar {
  height: 8px;
  border-radius: 4px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  overflow: hidden;
}
.alarm-fill { height: 100%; width: 0; background: #f59e0b; border-radius: 4px; }
.alarm-card.set .alarm-fill { animation: fill 2.2s linear infinite; }
.alarm-card.ringing .alarm-fill, .alarm-card.done .alarm-fill { width: 100%; animation: none; }
.alarm-card.ringing { box-shadow: 0 0 0 3px rgba(245, 158, 11, .25); animation: pulse 1s ease-in-out infinite; }
.alarm-state { margin-top: 6px; font-size: 12px; color: var(--vp-c-text-2); }
.alarm-card.ringing .alarm-state { color: #d97706; font-weight: 700; }
@keyframes fill { from { width: 0 } to { width: 100% } }
@keyframes pulse { 0%, 100% { transform: scale(1) } 50% { transform: scale(1.025) } }

/* ---------- 协程块 ---------- */
.coroutine-a {
  position: absolute;
  width: 84px;
  height: 36px;
  border-radius: 18px;
  background: #10b981;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 14px rgba(16, 185, 129, .4);
  transition: left .7s cubic-bezier(.4, 0, .2, 1), top .7s cubic-bezier(.4, 0, .2, 1),
              opacity .5s, transform .5s;
  z-index: 2;
  pointer-events: none;
}
.coroutine-b {
  position: absolute;
  left: 40%; top: 182px;
  width: 84px; height: 36px;
  border-radius: 18px;
  background: var(--vp-c-bg-elv);
  border: 1.5px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1;
}

/* ---------- 控制条 ---------- */
.controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
}
.btn {
  height: 32px;
  min-width: 32px;
  padding: 0 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 14px;
  cursor: pointer;
  transition: background .2s, border-color .2s;
}
.btn:hover:not(:disabled) { border-color: #10b981; color: #059669; }
.btn:disabled { opacity: .35; cursor: not-allowed; }
.btn.play { font-size: 13px; font-weight: 600; }
.dots { display: flex; gap: 6px; margin-left: 8px; flex: 1; justify-content: center; }
.dot {
  width: 8px; height: 8px;
  border-radius: 50%;
  background: var(--vp-c-divider);
  cursor: pointer;
  transition: background .3s, transform .3s;
}
.dot.on { background: #10b981; transform: scale(1.35); }
.counter { font-size: 12px; color: var(--vp-c-text-3); font-family: var(--vp-font-family-mono); }

/* ---------- 解说区 ---------- */
.note {
  padding: 12px 18px 16px;
  background: var(--vp-c-bg);
  border-top: 1px solid var(--vp-c-divider);
  min-height: 66px;
}
.note p { margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--vp-c-text-1); }

/* ---------- 过渡动画 ---------- */
.flip-enter-active, .flip-leave-active { transition: opacity .25s, transform .25s; }
.flip-enter-from { opacity: 0; transform: translateY(6px); }
.flip-leave-to { opacity: 0; transform: translateY(-6px); }
.fade-enter-active, .fade-leave-active { transition: opacity .4s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

/* ---------- 窄屏 ---------- */
@media (max-width: 700px) {
  .srd { overflow-x: auto; }
}
</style>
