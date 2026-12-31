<script setup lang="ts">
import {
  defineAsyncComponent,
  nextTick,
  ref,
  shallowRef,
  computed,
  onMounted,
  onBeforeUnmount,
  watch,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
import StandardReview from './StandardReview.vue'
const FrozenCases = defineAsyncComponent(() => import('./FrozenCases.vue'))
import SetEditor from './SetEditor.vue'
import TaskForm from './TaskForm.vue'
import LinkedAnswers from './LinkedAnswers.vue'
import ResearchReview from './ResearchReview.vue'
import {
  center,
  checkedQuery,
  scopeBook,
  destination,
  contextQuery,
  reportPath,
  issuesPath,
  invalidLocation,
} from '../../app/evaluationRoutes'
import { presetId, presetAgentId } from '../../domain/paperSources'

const router = useRouter()
const s = useSession(),
  query = useRoute().query
const book = shallowRef<Book>(),
  task = shallowRef<Run>(),
  previous = shallowRef<Dataset>()
const reviewId = ref(String(history.state?.answerDraft || ''))
const ticketId = ref(''),
  repairId = ref(''),
  example = ref('')
const ticket = computed(() => book.value?.standards?.find((x) => x.id === ticketId.value))
const correction = computed(() => book.value?.standards?.find((x) => x.id === repairId.value))
function chooseTicket(id: string) {
  edit()
  ticketId.value = id
}
async function sent(id: string) {
  edit()
  await refresh()
  ticketId.value = id
}
function correct() {
  const x = ticket.value
  if (!x?.own) return
  if (x.own.previous) edit(book.value?.datasets.find((d) => datasetKey(d) === x.own?.previous))
  else chooseDraft(x.own.input.draftId!)
  repairId.value = x.id
}
const root = ref<HTMLElement>()
function showStart() {
  void nextTick(() => root.value?.closest('.shell-body')?.scrollTo({ top: 0, behavior: 'instant' }))
}
watch(
  () => [task.value?.id, ticketId.value, reviewId.value, example.value, repairId.value],
  (now, before) => {
    if (now.some((v, i) => v && v !== before[i])) showStart()
  },
)
function activeReview(id: string) {
  return book.value?.standards?.find(
    (x) => x.own?.input.draftId === id && !x.own.previous && x.decision?.pass !== false,
  )
}
const pending = computed(() => book.value?.drafts?.find((d) => d.id === reviewId.value))
function chooseDraft(id: string) {
  edit()
  const existing = activeReview(id)
  if (existing) ticketId.value = existing.id
  else reviewId.value = id
}
const context = contextQuery(query)
const answers = query.tab === 'answers'
const research = query.panel === 'research' && !answers
const libraries = computed(
  () =>
    book.value?.libraries.filter(
      (l) =>
        l.research &&
        l.id !== presetId &&
        book.value?.targets.some((t) => t.library === l.id && t.app) &&
        s.data?.knowledge.libraries.some((v) => v.id === l.id && v.level >= 5),
    ) ?? [],
)
function enterAnswers() {
  void router.push({
    path: center,
    query: { ...context, tab: 'answers', library: query.library || libraries.value[0]?.id },
  })
}
function switchTab(tasks = false, dataset?: Dataset) {
  if (!answers && !query.taskId && (query.tab === 'tasks') === tasks) {
    if (tasks) form()
    else edit()
    return
  }
  void router.push({
    path: center,
    query: { ...context, tab: tasks ? 'tasks' : undefined, search: search.value || undefined },
    state: { evaluationDataset: dataset ? datasetKey(dataset) : '' },
  })
}
const search = ref(String(query.search || ''))
const includes = (name: string) => name.toLowerCase().includes(search.value.trim().toLowerCase())
const datasets = computed(() => book.value?.datasets.filter((d) => includes(d.name)) || [])
const queue = computed(() =>
  (book.value?.standards ?? []).filter((x) =>
    includes(
      [
        x.name,
        x.code,
        x.question,
        x.endpoint,
        x.decision ? (x.decision.pass ? '通过' : '退回') : '待复核',
      ].join(' '),
    ),
  ),
)
const draftRows = computed(() =>
  (book.value?.drafts ?? []).filter(
    (x) => !activeReview(x.id) && includes(x.question + ' ' + x.reason),
  ),
)
function taskType(t: Book['tasks'][number]) {
  return t.mode === '模拟注入'
    ? '模拟副本'
    : t.mode === '回放评分'
      ? '重新判分'
      : t.target.kind === '制度'
        ? '通用任务'
        : '科研任务'
}
const samples = computed(() =>
  !query.library &&
  !query.app &&
  !query.mode &&
  s.data?.evaluation.preset === 'manage' &&
  s.data.evaluation.presetEvidence
    ? [
        { code: 'archive11', title: 'P32 · 冻结回归', kind: '历史归档 · 70 题' },
        { code: 'base', title: '论文版本回归 · 复核前', kind: '隔离实验 · r16' },
        { code: 'final', title: '论文版本回归 · 复核后', kind: '隔离实验 · r17' },
        { code: 'design', title: '论文版本诊断 · S1', kind: '设计样例 · 模拟 · 8 题' },
      ]
    : [],
)
const shownSamples = computed(() => samples.value.filter((x) => includes(x.title + ' ' + x.kind)))
const sample = computed(() => samples.value.find((x) => x.code === example.value))
function chooseSample(code: string) {
  clear()
  example.value = code
}
const tasks = computed(
  () =>
    book.value?.tasks.filter((t) =>
      includes(
        [
          t.name,
          taskType(t),
          t.frozen?.object,
          t.frozen?.operation,
          t.mode,
          t.state,
          t.target.kind,
          t.target.label,
          t.id,
          book.value?.libraries.find((l) => l.id === t.target.library)?.name,
          ...(t.caseIds || []),
        ].join(' '),
      ),
    ) || [],
)
const archives = computed(() => book.value?.archives.filter((t) => includes(t.name)) || [])
const review = computed(() => {
  const target = book.value?.targets.find(
    (t) => t.kind === '科研' && (t.library === presetId || (!t.app && query.library === t.library)),
  )
  if (!target) return
  const demo = target.library === presetId
  return {
    path: center,
    query: {
      ...context,
      panel: 'research',
      library: target.library,
      app: demo ? presetAgentId : undefined,
      from: context.from || (demo ? 'assistant' : 'library'),
    },
  }
})
const tab = ref<'题集管理' | '评测任务'>(query.tab === 'tasks' ? '评测任务' : '题集管理')
const selected = ref<string>(query.tab === 'tasks' ? history.state.evaluationDataset || '' : ''),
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
      book.value?.libraries[0]?.id ||
      '',
  ),
)
const chosen = computed(() =>
  book.value?.datasets.find((d) => datasetKey(d) === task.value?.dataset),
)
const question = (id: string) => chosen.value?.rows.find((q) => q.id === id)
const done = computed(
  () =>
    task.value?.rows.filter((r) => !['待运行', '运行中', '已取消'].includes(r.status)).length || 0,
)
const remaining = computed(() => task.value?.rows.filter((r) => r.status === '待运行').length || 0)
const count = (status: string) => task.value?.rows.filter((r) => r.status === status).length || 0
// A new sidebar visit starts on datasets. Reload and Back keep the task of that entry.
const entry = history.state.aisEntry
const key = () =>
  [
    'evaluations',
    entry,
    s.data!.context.epoch,
    s.role,
    query.app || '',
    query.library || '',
    query.mode || '',
  ].join('.') + (query.taskId ? '@' + String(query.taskId) : '')
let driver: AbortController | undefined
let view = 0
function stop() {
  driver?.abort()
  driver = undefined
  driving.value = false
}
function clear() {
  ticketId.value = repairId.value = example.value = ''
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
  reviewId.value = ''
  previous.value = d
}
function form(d?: Dataset) {
  clear()
  tab.value = '评测任务'
  selected.value = d ? datasetKey(d) : ''
}
function reload() {
  error.value = ''
  return refresh(task.value?.id || String(query.taskId || '') || undefined)
}
async function refresh(id = task.value?.id) {
  const ticket = ++view
  const ctx = s.data!.context
  try {
    if (answers) {
      const q = checkedQuery(query)
      if (
        Object.keys(q).some(
          (k) =>
            ![
              'app',
              'library',
              'answer',
              'tab',
              'sdk',
              'preview',
              'case',
              'from',
              'other',
            ].includes(k),
        ) ||
        (q.case && q.case !== 'B01') ||
        !q.library ||
        q.library === presetId ||
        (q.answer && !q.app) ||
        (q.other && (!q.answer || q.answer === q.other))
      )
        throw Error(invalidLocation)
    }
    const data = scopeBook(
      await workspace(ctx),
      answers
        ? Object.fromEntries(
            Object.entries(query).filter(([k]) =>
              ['app', 'from', 'sdk', 'preview', 'library'].includes(k),
            ),
          )
        : query,
    )
    if (
      answers &&
      (!data.targets.some((t) => t.app && t.kind === '科研') ||
        !s.data?.knowledge.libraries.some((l) => l.id === query.library && l.level >= 5))
    )
      throw Error(invalidLocation)
    if (ticket !== view || ctx.role !== s.role || s.data?.context.epoch !== ctx.epoch) return
    if (id && id === query.taskId && data.archives.some((a) => a.id === id)) {
      await router.replace({ path: reportPath(id), query: context })
      return
    }
    if (id && !data.tasks.some((t) => t.id === id)) throw Error(invalidLocation)
    // History can point to a dataset removed from the current user's scope.
    if (!id && selected.value && !data.datasets.some((d) => datasetKey(d) === selected.value))
      throw Error(invalidLocation)
    const current = id ? await getTask(ctx, id) : undefined
    if (ticket !== view || ctx.role !== s.role || s.data?.context.epoch !== ctx.epoch) return
    book.value = data
    if (reviewId.value && activeReview(reviewId.value)) {
      ticketId.value = activeReview(reviewId.value)!.id
      reviewId.value = ''
    }
    if (reviewId.value && !pending.value) {
      reviewId.value = ''
      error.value = '待审核草稿已处理或不可访问'
    }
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
function restore() {
  if (!research && s.data)
    void refresh(
      (!answers && sessionStorage.getItem(key())) || String(query.taskId || '') || undefined,
    )
}
onMounted(restore)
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
    notes.value = {}
    approve.value = false
    restore()
  },
)
async function published(d: Dataset) {
  reviewId.value = ticketId.value = repairId.value = ''
  await refresh()
  if (book.value) switchTab(true, d)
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
    if (next.revision === 1) showStart()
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
    x.op === '继续' || x.op === '重试' || x.op === '重试评分',
  )
}
</script>
<template>
  <ResearchReview v-if="research" />
  <div ref="root" v-else class="evaluation stack">
    <header class="line">
      <RouterLink class="icon-btn" :to="book ? destination(query) : center" aria-label="返回来源"
        ><ArrowLeft
      /></RouterLink>
      <h1>评测中心</h1>
      <RouterLink v-if="review && !answers" class="text-action" :to="review">{{
        review.query.library === presetId ? '历史回放' : '科研核验'
      }}</RouterLink>
      <button
        v-if="answers && query.from === 'chat'"
        class="text-action"
        @click="router.push(destination(query))"
      >
        返回科研助手
      </button>
      <RouterLink
        v-if="book && ['a', 'editor'].includes(s.role)"
        class="text-action"
        :to="{ path: issuesPath, query: { library: context.library, app: context.app } }"
        >问题跟踪</RouterLink
      >
      <button class="action end" :disabled="busy || driving" @click="reload" aria-label="刷新">
        <RefreshCw /><span class="refresh-label">刷新</span>
      </button>
    </header>
    <div v-if="book && (context.library || context.app || context.mode)" class="line">
      <span
        >当前范围 · {{ book.libraries.map((l) => l.name).join('、')
        }}{{ context.app ? ' / ' + book.targets.at(-1)?.label : '' }}</span
      >
      <RouterLink class="text-action" :to="center">查看全部</RouterLink>
    </div>
    <nav v-if="book" class="line">
      <button
        :aria-pressed="!answers && tab === '题集管理'"
        :disabled="busy || driving"
        @click="switchTab()"
      >
        题集管理 · {{ datasets.length }}
      </button>
      <button
        :aria-pressed="!answers && tab === '评测任务'"
        :disabled="busy || driving"
        @click="switchTab(true)"
      >
        评测任务 · {{ tasks.length + archives.length }}
      </button>
      <button
        v-if="libraries.length"
        :aria-pressed="answers"
        :disabled="busy || driving"
        @click="enterAnswers"
      >
        关联原答
      </button>
      <input
        v-if="!answers"
        class="end"
        v-model="search"
        type="search"
        maxlength="128"
        aria-label="搜索评测"
        placeholder="搜索题集或任务"
      />
    </nav>
    <p v-if="error" role="alert">
      {{ error }}
      <RouterLink v-if="!book" :to="center" class="text-action">返回评测中心</RouterLink>
    </p>
    <LinkedAnswers v-if="book && answers" :book="book" />
    <div v-else-if="book" class="layout">
      <aside class="stack">
        <p
          v-if="
            search &&
            !(tab === '题集管理'
              ? datasets.length + queue.length + draftRows.length
              : tasks.length + archives.length + shownSamples.length)
          "
        >
          没有匹配结果
        </p>
        <template v-if="tab === '题集管理'">
          <button class="action" @click="edit()"><Plus />新建题集</button>
          <template v-if="queue.length">
            <strong>标准复核 · {{ queue.length }}</strong>
            <button
              type="button"
              v-for="x in queue"
              :key="x.id"
              class="history"
              :aria-pressed="x.id === ticketId"
              @click="chooseTicket(x.id)"
            >
              <strong>{{ x.name }} · v{{ x.version }}</strong
              ><small
                >{{ x.code }} ·
                {{
                  x.decision
                    ? x.decision.pass
                      ? '复核通过'
                      : '已退回'
                    : x.own
                      ? '等待复核'
                      : '待我复核'
                }}
                · {{ x.endpoint }}</small
              >
            </button>
          </template>
          <template v-if="draftRows.length">
            <strong>待审核草稿 · {{ draftRows.length }}</strong>
            <article v-for="d in draftRows" :key="d.id">
              <button
                class="text-action"
                :aria-pressed="d.id === reviewId"
                @click="chooseDraft(d.id)"
              >
                {{ d.question }}
              </button>
              <small>{{ d.reason }} · {{ d.evidence.length }} 条候选依据 · 未入集</small>
            </article>
          </template>
          <p v-if="!book.datasets.length && !queue.length">
            尚无题集。发布首个版本后即可创建评测任务。
          </p>
          <article v-for="d in datasets" :key="datasetKey(d)">
            <strong>{{ d.name }} · v{{ d.version }}</strong>
            <small
              >{{ d.kind }} · {{ d.rows.length }} 题 ·
              {{ book.libraries.find((l) => l.id === d.library)?.name }}</small
            >
            <div class="line">
              <button class="text-action" @click="switchTab(true, d)">创建任务</button>
              <button
                v-if="book.datasets.find((v) => v.id === d.id) === d"
                class="text-action"
                @click="edit(d)"
              >
                编辑新版
              </button>
            </div>
          </article>
        </template>
        <template v-else>
          <button
            class="action"
            :disabled="busy || driving"
            @click="book.datasets.length ? form() : switchTab()"
          >
            <Plus />新建任务
          </button>
          <p v-if="!search && !tasks.length && !archives.length" class="empty-tasks" role="status">
            暂无评测任务。{{
              book.datasets.length
                ? '选择题集版本和执行目标后即可开始评测。'
                : '请先创建并发布题集。'
            }}
          </p>
          <button
            class="history"
            v-for="v in tasks"
            :key="v.id"
            :aria-pressed="v.id === task?.id"
            :disabled="busy || driving"
            @click="open(v.id)"
          >
            <strong>{{ v.name }} · v{{ v.version }}</strong>
            <small
              >{{ v.target.label }} ·
              {{ book.libraries.find((l) => l.id === v.target.library)?.name }}</small
            >
            <small>{{ taskType(v) }} · {{ v.frozen?.object || '历史配置' }} </small>
            <small>{{ v.mode }} · {{ v.done }}/{{ v.total }} · {{ v.state }}</small>
            <small>{{ new Date(v.started).toLocaleString() }} · {{ v.id.slice(0, 6) }}</small>
          </button>
          <RouterLink
            v-for="a in archives"
            :key="a.id"
            class="history"
            :to="{ path: reportPath(a.id), query: { ...context, library: a.target.library } }"
          >
            <strong>{{ a.name }}</strong><small
              >科研归档 · {{ new Date(a.started).toLocaleString() }}</small
            >
          </RouterLink>
          <template v-if="shownSamples.length">
            <strong>归档与样例 · 不计入任务</strong>
            <button
              class="history"
              v-for="x in shownSamples"
              :key="x.code"
              :disabled="busy || driving"
              :aria-pressed="example === x.code"
              @click="chooseSample(x.code)"
            >
              <strong>{{ x.title }}</strong><small>{{ x.kind }} · 只读</small>
            </button>
          </template>
        </template>
      </aside>
      <FrozenCases v-if="tab === '评测任务' && sample" :key="sample.code" v-bind="sample" />
      <StandardReview
        v-else-if="tab === '题集管理' && ticket"
        :key="ticket.id"
        :item="ticket"
        @published="published"
        @correct="correct"
        @refresh="reload"
      />
      <section v-else-if="tab === '题集管理' && pending" class="stack">
        <div class="panel stack">
          <h2>待审核 · {{ pending.reason }}</h2>
          <p>
            库修订 {{ pending.revision }} · 应用 a{{ pending.version }} · {{ pending.point?.claim }}
            {{ pending.point?.evidence }}
          </p>
          <p class="caption" style="overflow-wrap: anywhere">原执行 {{ pending.execution }}</p>
          <p>候选依据仅供核对，请独立填写标准。审核发布前不参与评测。</p>
          <div class="line">
            <RouterLink
              class="text-action"
              :to="{
                path: center,
                query: {
                  tab: 'answers',
                  app: pending.app,
                  library: pending.library,
                  answer: pending.answer,
                },
              }"
              >核对关联原答</RouterLink
            >
            <RouterLink
              class="text-action"
              :to="{
                path: '/operation/history',
                query: {
                  locate: JSON.stringify([
                    pending.app,
                    pending.thread,
                    pending.turn,
                    pending.answer,
                  ]),
                  detail: pending.answer,
                },
              }"
              >返回问答详情</RouterLink
            >
          </div>
        </div>
        <SetEditor
          :key="pending.id + (correction?.id || '')"
          :correction="correction"
          @submitted="sent"
          :book="book"
          :initial="pending.library"
          :sample="{ app: pending.app, answer: pending.answer, draftId: pending.id }"
          @published="published"
        />
      </section>
      <SetEditor
        v-else-if="tab === '题集管理'"
        :key="correction?.id || (previous && datasetKey(previous))"
        :correction="correction"
        @submitted="sent"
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
            :to="{ path: issuesPath, query: { id: task.issueId } }"
            >返回问题单</RouterLink
          >
          <button v-if="!driving && chosen" class="text-action" @click="form(chosen)">
            新建同题集任务
          </button>
          <h2>{{ task.name }} · v{{ task.version }}</h2>
          <strong class="state">{{ task.state }}</strong><small>{{ task.id.slice(0, 6) }}</small>
          <RouterLink
            v-if="!driving && task.state !== '运行中'"
            :to="{ path: reportPath(task.id), query: { ...context, library: task.target.library } }"
            class="action end"
            >查看评测报告</RouterLink
          >
        </div>
        <div v-if="task.frozen" class="callout stack">
          <strong
            >{{ task.frozen.object }} · {{ task.frozen.operation }} ·
            {{ task.frozen.count }} 份可见资料</strong
          >
          <small
            >执行时 {{ task.frozen.library }} r{{ task.target.revision }} · 权限修订
            {{ task.frozen.access }} · 题集 v{{ task.version }} ·
            {{ task.target.model }}（配置）</small
          >
          <small v-if="task.target.config && task.target.kind === '制度'"
            >召回上限 {{ task.target.config.recall }} · 上下文上限 {{ task.target.config.limit }} ·
            重排 {{ task.target.config.rerank ? '开启' : '关闭' }} · 提示词
            {{ task.target.config.promptVersion || '默认' }}</small
          >
          <span v-if="task.inject">隔离副本，仅用于诊断，不修改原任务成绩。</span>
        </div>
        <p>
          {{ task.mode }} · {{ task.target.label }} ·
          {{ book.libraries.find((l) => l.id === task!.target.library)?.name }} r{{
            task.target.revision
          }}
          · {{ task.generate ? '严格受约束生成' : task.remote ? '严格模型核验' : '本次无模型调用' }}
        </p>
        <p>
          {{ task.policy }} · {{ task.rules.join('、') }}
          <span v-if="task.source"> · 原任务 {{ task.source.slice(0, 6) }}</span
          ><span v-if="task.inject">
            · {{ task.inject }} {{ task.exercise ? '仅替换副本 E1' : '已移除副本引用' }}</span
          >
        </p>
        <div class="line">
          <strong>已运行 {{ done }} / {{ task.rows.length }}</strong>
          <template v-for="status in ['通过', '未通过', '失败', '待评审', '已取消']" :key="status">
            <RouterLink
              v-if="!driving && count(status)"
              class="text-action"
              :to="{
                path: reportPath(task.id),
                query: { ...context, library: task.target.library, result: status },
              }"
              >{{ status === '失败' ? '执行失败' : status }} {{ count(status) }}</RouterLink
            >
            <span v-else>{{ status === '失败' ? '执行失败' : status }} {{ count(status) }}</span>
          </template>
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
            <b>{{ row.id }}</b> {{ question(row.id)?.question }}
            <strong :class="{ bad: ['未通过', '失败'].includes(row.status) }">{{
              row.status
            }}</strong>
          </summary>
          <RouterLink
            v-if="!driving"
            class="text-action"
            :to="{
              path: reportPath(task.id),
              query: { ...context, library: task.target.library, case: row.id },
            }"
            >查看逐题详情</RouterLink
          >
          <div v-for="(a, j) in row.attempts" :key="a.id" class="attempt stack">
            <RouterLink
              v-if="
                ['a', 'editor'].includes(s.role) &&
                (a.error || Object.values(a.checks).includes(false)) &&
                task.state === '已完成'
              "
              class="text-action"
              :to="{
                path: issuesPath,
                query: {
                  library: task.target.library,
                  app: task.target.app || undefined,
                  run: task.id,
                  row: row.id,
                  ref: a.id,
                },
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
                预期关键词 · {{ question(row.id)?.expected || '未设置' }}　预期证据 ·
                {{ question(row.id)?.evidence || '未设置' }}
              </p>
              <p v-if="a.output.paper?.issues.length" class="bad">
                {{ a.output.paper.issues.join('、') }}
              </p>
              <p class="answer">{{ a.output.text }}</p>
              <p>
                {{ task.target.kind === '科研' ? '已选证据版本' : '候选' }} ·
                {{ a.output.retrieved.join('、') || '无' }}
              </p>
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
          <div class="line" v-if="latest(row)?.scoreError">
            <span>评分执行异常，已保留原交付。</span>
            <button
              class="action"
              v-if="task.state === '待评审' && !task.sealed"
              :disabled="busy || driving"
              @click="act({ op: '重试评分', id: row.id })"
            >
              仅重试评分
            </button>
          </div>
          <div class="line" v-else-if="row.status === '待评审' && task.state === '待评审'">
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
        <button class="text-action" @click="switchTab()">先创建并发布题集</button>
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
.empty-tasks {
  color: var(--muted);
  line-height: 1.7;
  padding: 12px 0;
}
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
@media (max-width: 480px) {
  .refresh-label {
    display: none;
  }
  header .action {
    padding-inline: 7px;
  }
  nav input.end {
    width: 100%;
    margin: 0;
  }
}
</style>
