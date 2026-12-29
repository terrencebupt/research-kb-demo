<script setup lang="ts">
import { ref, shallowRef, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, Plus, RefreshCw } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import {
  workspace,
  startTask,
  getTask,
  updateTask,
  stepTask,
  type Book,
} from '../../application/evaluations'
import {
  datasetKey,
  latest,
  refKey,
  type Settings,
  type Dataset,
  type Run,
  type Action,
} from '../../domain/evaluations'
import { modelState } from '../../domain/paperExecution'
import SetEditor from './SetEditor.vue'
import TaskForm from './TaskForm.vue'

const s = useSession(),
  query = useRoute().query
const book = shallowRef<Book>(),
  task = shallowRef<Run>(),
  previous = shallowRef<Dataset>()
const tab = ref<'题集管理' | '评测任务'>('题集管理')
const selected = ref(''),
  busy = ref(false),
  error = ref(''),
  approve = ref(false),
  driving = ref(false)
const notes = ref<Record<number, string>>({})
const initial = computed(() =>
  String(
    query.library ||
      book.value?.targets.find((t) => t.app === query.app)?.library ||
      book.value?.libraries.find((l) => l.id === 'A')?.id ||
      '',
  ),
)
const chosen = computed(() =>
  book.value?.datasets.find((d) => datasetKey(d) === task.value?.dataset),
)
const done = computed(
  () =>
    task.value?.rows.filter((r) => !['待运行', '运行中', '已取消'].includes(r.status)).length || 0,
)
const remaining = computed(() => task.value?.rows.filter((r) => r.status === '待运行').length || 0)
const count = (status: string) => task.value?.rows.filter((r) => r.status === status).length || 0
const key = () =>
  [
    'evaluations',
    s.data!.context.epoch,
    s.role,
    query.app || '',
    query.library || '',
    query.mode || '',
  ].join('.')
let driver: AbortController | undefined
let view = 0
function stop() {
  driver?.abort()
  driver = undefined
  driving.value = false
}
function clear() {
  view++
  stop()
  task.value = undefined
  notes.value = {}
  approve.value = false
  error.value = ''
  sessionStorage.removeItem(key())
}
function edit(d?: Dataset) {
  clear()
  tab.value = '题集管理'
  previous.value = d
}
function form(d?: Dataset) {
  clear()
  tab.value = '评测任务'
  selected.value = d ? datasetKey(d) : ''
}
function reload() {
  error.value = ''
  return refresh()
}
async function refresh(id = task.value?.id) {
  const ticket = ++view
  const ctx = s.data!.context
  try {
    const data = await workspace(ctx)
    const current = id ? await getTask(ctx, id) : undefined
    if (ticket !== view || ctx.role !== s.role || s.data?.context.epoch !== ctx.epoch) return
    book.value = data
    if (current) {
      task.value = current
      tab.value = '评测任务'
      sessionStorage.setItem(key(), current.id)
    }
  } catch (e) {
    if (ticket !== view) return
    clear()
    book.value = undefined
    error.value = (e as Error).message
  }
}
onMounted(() => refresh(String(query.taskId || '') || sessionStorage.getItem(key()) || undefined))
onBeforeUnmount(() => {
  view++
  stop()
})
watch(
  () =>
    JSON.stringify([
      s.role,
      s.data?.context,
      s.data?.knowledge.accessRevision,
      s.data?.knowledge.libraries.map((l) => [l.id, l.level, l.revision, l.state]),
      s.data?.agents.map((a) => [a.id, a.level, a.version]),
    ]),
  () => {
    view++
    stop()
    book.value = undefined
    task.value = undefined
    previous.value = undefined
    selected.value = ''
    if (s.data) void refresh(sessionStorage.getItem(key()) || undefined)
  },
)
async function published(d: Dataset) {
  await refresh()
  if (book.value) form(d)
}
async function open(id: string) {
  clear()
  await refresh(id)
}
async function drive(run: Run) {
  const ctx = s.data!.context
  const control = new AbortController()
  driver = control
  driving.value = true
  try {
    while (run.state === '运行中' && !control.signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 160))
      if (control.signal.aborted) return
      run = await stepTask(ctx, run.id, run.revision, control.signal, (active) => {
        if (!control.signal.aborted) task.value = active
      })
      if (control.signal.aborted) return
      task.value = run
    }
  } catch (e) {
    if (!control.signal.aborted) error.value = (e as Error).message
  } finally {
    if (driver === control) {
      stop()
      await refresh(run.id)
    }
  }
}
async function change(fn: () => Promise<Run>, execute: boolean) {
  if (busy.value) return
  const ticket = ++view
  busy.value = true
  error.value = ''
  try {
    const next = await fn()
    if (ticket !== view) return
    stop()
    task.value = next
    sessionStorage.setItem(key(), next.id)
    approve.value = false
    if (execute) void drive(next)
    else await refresh(next.id)
  } catch (e) {
    if (ticket !== view) return
    error.value = (e as Error).message
    if (task.value) await refresh()
  } finally {
    busy.value = false
  }
}
function start(v: Settings, approved: boolean) {
  return change(() => startTask(s.data!.context, v, crypto.randomUUID(), approved), true)
}
function act(x: Action) {
  const r = task.value!,
    ctx = s.data!.context
  return change(
    async () => {
      const rev =
        x.op === '暂停' || x.op === '取消' ? (await getTask(ctx, r.id)).revision : r.revision
      return updateTask(ctx, r.id, rev, x)
    },
    x.op === '继续' || x.op === '重试',
  )
}
</script>
<template>
  <div class="evaluation stack">
    <header class="line">
      <RouterLink class="icon-btn" to="/agent" aria-label="返回智能体"><ArrowLeft /></RouterLink>
      <h1>评测工作区</h1>
      <RouterLink
        v-if="['a', 'editor'].includes(s.role)"
        class="text-action"
        to="/agent/evaluations/issues"
        >问题跟踪</RouterLink
      >
      <button class="action end" :disabled="busy || driving" @click="reload">
        <RefreshCw />刷新
      </button>
    </header>
    <nav class="line">
      <button :aria-pressed="tab === '题集管理'" :disabled="busy || driving" @click="edit()">
        题集管理 · {{ book?.datasets.length || 0 }}
      </button>
      <button :aria-pressed="tab === '评测任务'" :disabled="busy || driving" @click="form()">
        评测任务 · {{ book?.tasks.length || 0 }}
      </button>
    </nav>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="book" class="layout">
      <aside class="stack">
        <template v-if="tab === '题集管理'">
          <button class="action" @click="edit()"><Plus />新建题集</button>
          <p v-if="!book.datasets.length">尚无题集。发布首个版本后即可创建评测任务。</p>
          <article v-for="d in book.datasets" :key="datasetKey(d)">
            <strong>{{ d.name }} · v{{ d.version }}</strong>
            <small
              >{{ d.kind }} · {{ d.rows.length }} 题 ·
              {{ book.libraries.find((l) => l.id === d.library)?.name }}</small
            >
            <div class="line">
              <button class="text-action" @click="form(d)">创建任务</button>
              <button
                v-if="d.kind === '制度' && book.datasets.find((v) => v.id === d.id) === d"
                class="text-action"
                @click="edit(d)"
              >
                编辑新版
              </button>
            </div>
          </article>
        </template>
        <template v-else>
          <button class="action" :disabled="busy || driving" @click="form()">
            <Plus />新建任务
          </button>
          <button
            class="history"
            v-for="v in book.tasks"
            :key="v.id"
            :aria-pressed="v.id === task?.id"
            :disabled="busy || driving"
            @click="open(v.id)"
          >
            <strong>{{ v.name }} · v{{ v.version }}</strong>
            <small>{{ v.mode }} · {{ v.done }}/{{ v.total }} · {{ v.state }}</small>
            <small>{{ new Date(v.started).toLocaleString() }} · {{ v.id.slice(0, 6) }}</small>
          </button>
        </template>
      </aside>
      <SetEditor
        v-if="tab === '题集管理'"
        :key="previous && datasetKey(previous)"
        :book="book"
        :initial="initial"
        :previous="previous"
        @published="published"
      />
      <section v-else-if="task" class="panel stack">
        <div class="line">
          <RouterLink
            v-if="task.issueId"
            class="text-action"
            :to="{ path: '/agent/evaluations/issues', query: { id: task.issueId } }"
            >返回问题单</RouterLink
          >
          <h2>{{ task.name }} · v{{ task.version }}</h2>
          <strong class="state">{{ task.state }}</strong><small>{{ task.id.slice(0, 6) }}</small>
          <RouterLink
            v-if="!driving && task.state !== '运行中'"
            :to="'/agent/evaluations/report/' + task.id"
            class="action end"
            >查看评测报告</RouterLink
          >
        </div>
        <p>
          {{ task.mode }} · {{ task.target.label }} ·
          {{ book.libraries.find((l) => l.id === task!.target.library)?.name }} r{{
            task.target.revision
          }}
          · {{ task.remote ? '严格模型核验' : '本次无模型调用' }}
        </p>
        <p>
          {{ task.policy }} · {{ task.rules.join('、') }}
          <span v-if="task.source"> · 原任务 {{ task.source.slice(0, 6) }}</span
          ><span v-if="task.inject"> · {{ task.inject }} 已移除副本引用</span>
        </p>
        <div class="line">
          <strong>已运行 {{ done }} / {{ task.rows.length }}</strong>
          <span v-for="status in ['通过', '未通过', '失败', '待评审', '已取消']" :key="status"
            >{{ status }} {{ count(status) }}</span
          >
        </div>
        <progress :value="done" :max="task.rows.length" aria-label="任务进度" />
        <p class="callout" v-if="task.state === '运行中' && !driving">
          此页面未在执行。若其他页面也已停止，请先暂停再继续。中断的请求可能已计费。
        </p>
        <label
          class="check"
          v-if="
            task.remote &&
            task.state !== '已取消' &&
            (task.state === '已暂停' ||
              (task.state !== '运行中' && (count('失败') || count('未通过'))))
          "
          ><input type="checkbox" v-model="approve" />授权本次{{
            task.state === '已暂停' ? '继续' : '重试'
          }}，预计调用 0–{{
            task.state === '已暂停' ? remaining : 1
          }}
          次，费用按服务商实际用量结算</label
        >
        <div class="line">
          <button
            class="action"
            v-if="task.state === '运行中'"
            :disabled="busy"
            @click="act({ op: '暂停' })"
          >
            暂停
          </button>
          <button
            class="action primary"
            v-if="task.state === '已暂停'"
            :disabled="busy || (task.remote && !approve)"
            @click="act({ op: '继续', approved: approve })"
          >
            继续
          </button>
          <button
            class="action"
            v-if="['运行中', '已暂停', '待评审'].includes(task.state)"
            :disabled="busy"
            @click="act({ op: '取消' })"
          >
            取消任务
          </button>
        </div>
        <details v-for="(row, i) in task.rows" :key="task.id + row.id" class="result">
          <summary>
            <b>{{ row.id }}</b> {{ chosen?.rows[i].question }}
            <strong :class="{ bad: ['未通过', '失败'].includes(row.status) }">{{
              row.status
            }}</strong>
          </summary>
          <div v-for="(a, j) in row.attempts" :key="a.id" class="attempt stack">
            <RouterLink
              v-if="
                ['a', 'editor'].includes(s.role) &&
                (a.error || Object.values(a.checks).includes(false)) &&
                task.state === '已完成'
              "
              class="text-action"
              :to="{
                path: '/agent/evaluations/issues',
                query: { run: task.id, row: row.id, ref: a.id },
              }"
              >跟踪问题</RouterLink
            >
            <small>第 {{ j + 1 }} 次 · {{ new Date(a.started).toLocaleString() }}</small>
            <small v-if="task.remote && (a.failure || a.output)">{{
              modelState(a.failure ?? a.output!.trace)
            }}</small>
            <p v-if="a.error" class="bad">{{ a.error }}</p>
            <template v-if="a.output">
              <p v-if="chosen?.kind === '制度'">
                预期关键词 · {{ chosen.rows[i].expected || '未设置' }}　预期证据 ·
                {{ chosen.rows[i].evidence || '未设置' }}
              </p>
              <p v-if="a.output.paper?.issues.length" class="bad">
                {{ a.output.paper.issues.join('、') }}
              </p>
              <p class="answer">{{ a.output.text }}</p>
              <p>候选 · {{ a.output.retrieved.join('、') || '无' }}</p>
              <p v-for="(src, k) in a.output.sources" :key="k">
                {{ refKey(src) }} · {{ src.title }} · {{ src.quote }}
              </p>
              <p v-if="!a.output.sources.length">无引用</p>
              <div class="line">
                <span v-for="(pass, label) in a.checks" :key="label" :class="{ bad: !pass }"
                  >{{ label }} · {{ pass ? '通过' : '未通过' }}</span
                >
              </div>
              <p v-if="a.review">评审意见 · {{ a.review.note }}</p>
            </template>
          </div>
          <div class="line" v-if="row.status === '待评审' && task.state === '待评审'">
            <input v-model="notes[i]" placeholder="评审意见" maxlength="500" />
            <button
              v-for="flag in [true, false]"
              :key="String(flag)"
              class="action"
              :disabled="busy || !notes[i]?.trim()"
              @click="act({ op: '评审', id: row.id, pass: flag, note: notes[i] })"
            >
              {{ flag ? '评审通过' : '评审不通过' }}
            </button>
          </div>
          <button
            v-if="
              !task.sealed &&
              ['失败', '未通过'].includes(row.status) &&
              ['待评审', '已完成'].includes(task.state)
            "
            class="action"
            :disabled="busy || (task.remote && !approve)"
            @click="act({ op: '重试', id: row.id, approved: approve })"
          >
            重试本题
          </button>
          <span v-if="!latest(row)">暂无执行记录</span>
        </details>
      </section>
      <TaskForm
        v-else-if="book.datasets.length"
        :key="selected"
        :book="book"
        :initial="selected"
        :busy="busy"
        @start="start"
      />
      <section class="panel" v-else>
        <button class="text-action" @click="edit()">先创建并发布题集</button>
      </section>
    </div>
  </div>
</template>
<style scoped>
.evaluation {
  max-width: 1230px;
  margin: 0 auto;
  padding: 26px;
  overflow-wrap: anywhere;
}
.evaluation :deep(.stack),
.evaluation.stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.evaluation :deep(.line) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}
h1 {
  font-size: 22px;
  line-height: 32px;
}
.evaluation :deep(h2) {
  font-size: 17px;
  line-height: 26px;
}
.end {
  margin-left: auto;
}
nav {
  border-bottom: 1px solid var(--line);
}
nav button {
  padding: 8px 2px 12px;
  color: var(--secondary);
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  color: var(--accent);
  border-color: currentColor;
  font-weight: 600;
}
.layout {
  display: grid;
  grid-template-columns: 235px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
article,
.history {
  display: grid;
  gap: 6px;
  text-align: left;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.history[aria-pressed='true'],
.evaluation :deep(.action[aria-pressed='true']) {
  color: var(--accent);
  border-color: currentColor;
  background: #f3f6ff;
}
.evaluation :deep(.panel) {
  padding: 22px;
  border: 1px solid var(--line);
  border-radius: 14px;
  min-width: 0;
}
.evaluation :deep(p),
.evaluation :deep(small) {
  color: var(--secondary);
  line-height: 1.65;
}
.evaluation :deep(.pair) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.evaluation :deep(label) {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.evaluation :deep(.check) {
  display: flex;
  align-items: center;
  gap: 6px;
}
.evaluation :deep(:is(input:not([type='checkbox']), select, textarea)) {
  padding: 8px 10px;
  min-width: 0;
  max-width: 100%;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: white;
}
.evaluation :deep(.primary) {
  color: white;
  background: var(--accent);
  border-color: var(--accent);
}
.evaluation :deep(.primary:hover) {
  background: #20387a;
}
.evaluation :deep(.bad),
.evaluation :deep([role='alert']) {
  color: #ac3030;
}
.evaluation :deep(.callout) {
  background: #f4f7fc;
  padding: 14px;
  border-radius: 10px;
}
.evaluation :deep(summary) {
  cursor: pointer;
  color: var(--accent);
}
progress {
  accent-color: var(--accent);
  width: 100%;
  height: 9px;
}
.state,
.result strong {
  color: #166952;
}
.result {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
.result summary {
  color: var(--ink);
}
.result summary b {
  margin-right: 12px;
}
.result strong {
  float: right;
}
.attempt {
  padding: 14px;
  background: var(--aside);
  margin: 10px 0;
  border-radius: 8px;
}
.answer {
  white-space: pre-wrap;
}
@media (max-width: 920px) {
  .layout,
  .evaluation :deep(.pair) {
    grid-template-columns: minmax(0, 1fr);
  }
  aside {
    max-height: 220px;
    overflow: auto;
  }
  .evaluation {
    padding: 14px;
  }
}
</style>
