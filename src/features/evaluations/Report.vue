<script setup lang="ts">
import { safeText } from '../../domain/retrievalTrace'
import { computed, ref, shallowRef, watch, nextTick, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Link2, X } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import {
  center,
  reportPath,
  contextQuery,
  issuesPath,
  reportFilters,
  checkedQuery,
  matchesScope,
  invalidLocation,
} from '../../app/evaluationRoutes'
import {
  readReport,
  createCitationExercise,
  type ReportAccess,
} from '../../application/evaluations'
import {
  selectReport,
  details,
  filters,
  exportReport,
  changes,
  compare,
  delta,
  executionDifference,
  groups,
  metrics,
  negative,
  parts,
  type Scope,
} from '../../domain/evaluationReport'
import { readRetrieval } from '../../application/readRetrieval'
import { canReplay, diagnosisTask } from '../../domain/diagnosisLab'
import { latest } from '../../domain/evaluations'
import CaseSnapshot from './CaseSnapshot.vue'
import Cohort from './Cohort.vue'
import FaultPairs from './FaultPairs.vue'
const session = useSession(),
  route = useRoute(),
  router = useRouter()
const id = String(route.params.run)
const str = (key: string) => (typeof route.query[key] === 'string' ? String(route.query[key]) : '')
const other = str('other'),
  focus = str('case'),
  anchor = str('anchor')
const labels = {
  edition: '适用稿别',
  result: '执行结果',
  faultType: '错误类型',
  progress: '处理状态',
}
const scope: Scope = {
  edition: str('edition'),
  result: str('result'),
  faultType: str('faultType'),
  progress: str('progress'),
  group: str('group'),
  search: str('search'),
  change: str('change'),
  metric: str('metric'),
  part: str('part'),
}
const input = ref(scope.search || '')
const data = shallowRef<Awaited<ReturnType<typeof readReport>>>()
const task = computed(() => data.value?.current.task)
const view = computed(
  () => data.value && selectReport(data.value.current, data.value.previous, scope),
)
function displayMetric(metric: string) {
  if (metric === '版本不符') return '跨版错引'
  if (metric === '引用正确' && data.value?.current.dataset.rows.some((r) => r.trial))
    return '观点支持'
  return metric
}
const blind = ref(history.state?.judgeReport === id)
const labs = shallowRef<ReturnType<typeof diagnosisTask>>([])
const labBase = computed(
  () =>
    data.value &&
    selectReport(data.value.current, undefined, {}).visible.find((l) => l.id === 'B01')?.now,
)
const labMode = computed(() => !!labs.value.length)
const failedOnly = ref(false),
  picked = ref('')
const sample = computed(() => labs.value.find((v) => v.id === picked.value))
const rowId = computed(() => picked.value || focus)
const line = computed(() =>
  labMode.value ? undefined : view.value?.visible.find((l) => l.id === rowId.value),
)
const nav = computed(() =>
  labMode.value
    ? labs.value
        .filter((x) => !failedOnly.value || x.snapshot.generation?.grade?.result === '未通过')
        .map((x) => ({ id: x.id, status: x.snapshot.generation?.grade?.result }))
    : (view.value?.visible.map((x) => ({ id: x.id, status: x.item.row.status })) ?? []),
)
const index = computed(() => nav.value.findIndex((v) => v.id === rowId.value))
const shownId = (key: string) =>
  blind.value
    ? '样本 ' + String(nav.value.findIndex((x) => x.id === key) + 1).padStart(2, '0')
    : key.split('/').at(-1)
const cohortItems = computed(() => view.value?.visible.flatMap((l) => (l.now ? [l.now] : [])) ?? [])
const cohortLabs = computed(() => labs.value.filter((v) => nav.value.some((x) => x.id === v.id)))
const sampleStep = ref<number>()
const stageNumber = /^stage-(?:[1-9]|1[0-3])$/.test(anchor) ? Number(anchor.slice(6)) : undefined
const returnState = history.state?.cohortTask === id ? history.state.cohort : undefined
function drill(key: string, n: number, state: string) {
  if (labMode.value) {
    sampleStep.value = n
    return choose(key)
  }
  return set({ case: key, anchor: 'stage-' + n }, state)
}
const entries = ref<HTMLDivElement>()
const labAvailable = ref(false)
let originButton: HTMLElement | undefined
function restore(key: string, anchor?: string) {
  const buttons = Array.from(
    entries.value?.querySelectorAll<HTMLButtonElement>('button.entry') ?? [],
  )
  const el =
    buttons.find((b) => b.dataset.id === key && b.dataset.anchor === (anchor || '')) ??
    buttons.find((b) => b.dataset.id === key)
  if (el) {
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest' })
  }
}
async function showLab() {
  const token = version
  if (!session.data || !labBase.value?.attempt) return
  const record = await readRetrieval(session.data.context, labBase.value.attempt.id, 1)
  if (token !== version) return
  if (record.state !== '完成' || !canReplay(record.detail)) {
    error.value = '当前无法读取完整对照资料，请核对权限和原任务。'
    return
  }
  labs.value = diagnosisTask(record.detail)
  failedOnly.value = false
}
async function choose(key: string, anchor?: string) {
  if (!labMode.value && !blind.value) return set({ case: key, anchor })
  if (!picked.value) originButton = document.activeElement as HTMLElement
  picked.value = key
  await nextTick()
  if (!modal.value?.open) modal.value?.showModal()
  if (modal.value) modal.value.scrollTop = 0
  modal.value?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
}
async function closeDetail() {
  if (focus) return set({})
  const key = picked.value
  modal.value?.close()
  picked.value = ''
  sampleStep.value = undefined
  await nextTick()
  if (originButton?.isConnected) originButton.focus()
  else restore(key)
}
function toggleBlind() {
  blind.value = !blind.value
  if (modal.value) modal.value.scrollTop = 0
}

const related = computed(
  () => data.value?.current.tracking?.find((t) => t.id === line.value?.id)?.related,
)

const pairs = computed(() =>
  data.value?.previous ? compare(data.value.current, data.value.previous) : [],
)
function subtitle(id: string) {
  const item = view.value?.visible.find((l) => l.id === id)?.item
  if (!item) return ''
  const { versions, errors, progress } = details(item)
  return [...versions, ...errors, progress].filter(Boolean).join(' · ')
}
const fault = str('tab') === 'fault'
const modal = ref<HTMLDialogElement>()
watch(modal, (el, _, cleanup) => {
  const bar = el?.querySelector<HTMLElement>('.bar')
  if (!el || !bar) return
  const observer = new ResizeObserver(() =>
    el.style.setProperty('--bar-height', bar.offsetHeight + 'px'),
  )
  observer.observe(bar)
  cleanup(() => observer.disconnect())
})
const error = ref(''),
  info = ref('')
let version = 0
onBeforeUnmount(() => {
  version++
})
const back = computed(() =>
  data.value
    ? {
        path: center,
        query: {
          ...contextQuery(route.query),
          tab: data.value.current.legacy ? 'tasks' : undefined,
          taskId: data.value.current.legacy ? undefined : id,
        },
      }
    : center,
)
async function verifiedReport(purpose: ReportAccess = '查看') {
  const q = checkedQuery(route.query)
  if (
    Object.entries(filters).some(([k, values]) => q[k] && !values.includes(q[k])) ||
    !id ||
    (q.taskId && q.taskId !== id) ||
    q.other === id ||
    q.id ||
    q.run ||
    q.turn ||
    q.ref ||
    q.row ||
    q.failure ||
    q.panel ||
    q.answer ||
    (q.tab && q.tab !== 'fault') ||
    (q.group && ![...groups, '版本不符'].includes(q.group)) ||
    (q.change && (!other || !changes.some((c) => c === q.change))) ||
    (q.part && (!q.metric || !parts.some((c) => c === q.part))) ||
    (q.metric && ![...metrics, '差异完整', '检索命中', '回答通过'].includes(q.metric)) ||
    (anchor && !focus)
  )
    throw Error(invalidLocation)
  const result = await readReport(session.data!.context, id, other, purpose)
  if (!matchesScope(result.target, q) || (fault && result.current.dataset.kind !== '科研'))
    throw Error(invalidLocation)
  result.choices = result.choices.filter((v) => matchesScope(v.target, q))
  if (other && !result.choices.some((v) => v.id === other)) throw Error(invalidLocation)
  const projection = selectReport(result.current, result.previous, scope)
  if (
    (focus &&
      !projection.entries.some(
        (v) => v.id === focus && (!anchor || !!stageNumber || v.anchor === anchor),
      )) ||
    (q.metric && !projection.cards.some((c) => c.metric === q.metric))
  )
    throw Error(invalidLocation)
  return result
}
async function load() {
  const seq = ++version
  data.value = undefined
  labs.value = []
  picked.value = ''
  labAvailable.value = false
  error.value = ''
  if (!session.data) return
  try {
    const result = await verifiedReport()
    if (seq !== version) return
    data.value = result
    await nextTick()
    if (focus && line.value) {
      modal.value?.showModal()
      modal.value?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
    } else if (history.state?.restoreReport === id)
      restore(history.state.restoreKey, history.state.restoreAnchor)
    const source = labBase.value?.row
    const execution = source && latest(source)?.output?.trace
    if (execution?.retrievalVersion && source?.status === '通过' && !result.current.task.source) {
      const r = await readRetrieval(session.data!.context, execution.id, execution.retrievalVersion)
      if (seq === version) {
        labAvailable.value = r.state === '完成' && !!canReplay(r.detail)
        const returnTo = history.state?.reviewSample
        if (returnTo && labAvailable.value && !focus && !blind.value) {
          await showLab()
          if (seq !== version) return
          if (labs.value.some((x) => x.id === returnTo)) {
            failedOnly.value = true
            await nextTick()
            restore(returnTo)
            await choose(returnTo)
          }
          history.replaceState({ ...history.state, reviewSample: null }, '')
        }
      }
    }
  } catch (e) {
    if (seq === version) error.value = (e as Error).message
  }
}
watch(
  () =>
    JSON.stringify([
      session.data?.context,
      session.data?.authRevision,
      session.data?.traceAccess,
      session.data?.knowledge.accessRevision,
      session.data?.knowledge.libraries.map((l) => [l.id, l.level, l.revision, l.state]),
      session.data?.agents.map((a) => [a.id, a.level, a.version]),
    ]),
  load,
  { immediate: true },
)
function set(query: Record<string, string | undefined>, cohort?: string) {
  return router.replace({
    path: route.path,
    state: {
      cohortTask: id,
      cohort: cohort ?? (focus && !blind.value ? returnState : null),
      judgeReport: blind.value ? id : null,
      restoreReport: focus && !query.case ? id : null,
      restoreKey: focus,
      restoreAnchor: anchor,
    },
    query: { ...route.query, case: undefined, anchor: undefined, ...query },
  })
}
function reset() {
  return set({
    group: undefined,
    edition: undefined,
    result: undefined,
    faultType: undefined,
    progress: undefined,
    search: undefined,
    change: undefined,
    part: undefined,
    metric: undefined,
    tab: undefined,
  })
}
const value = (e: Event) => (e.target as HTMLSelectElement).value
function move(n: number) {
  const l = nav.value[index.value + n]
  if (l) {
    sampleStep.value = undefined
    return choose(l.id)
  }
}
async function recheck(purpose: ReportAccess = '查看') {
  const old = data.value
  const seq = version
  const fresh = await verifiedReport(purpose)
  if (
    !old ||
    seq !== version ||
    old !== data.value ||
    fresh.current.task.revision !== old.current.task.revision ||
    fresh.previous?.task.revision !== old.previous?.task.revision
  )
    throw Error('任务或权限已变化，请刷新后重试')
  return fresh
}
const creating = ref(false)
async function exercise() {
  if (creating.value || !session.data || !line.value?.now?.attempt) return
  creating.value = true
  const refId = line.value.now.attempt.id
  try {
    await recheck()
    const run = await createCitationExercise(session.data.context, id, refId)
    await router.push({
      path: reportPath(run.id),
      query: { library: run.target.library, case: 'B01', other: id },
    })
  } catch (e) {
    info.value = (e as Error).message
  } finally {
    creating.value = false
  }
}
async function copy() {
  try {
    await recheck('复制')
  } catch (e) {
    data.value = undefined
    error.value = (e as Error).message
    return
  }
  try {
    const q = { ...route.query }
    q.case = rowId.value
    if (picked.value) delete q.anchor
    // A shared locator contains identifiers, never free-text queries.
    delete q.search
    await navigator.clipboard.writeText(
      new URL(router.resolve({ path: route.path, query: q }).href, location.href).href,
    )
    info.value = '已复制，需在有权限的原浏览器中打开'
  } catch {
    info.value = '复制失败，请检查剪贴板权限后重试'
  }
}
async function download() {
  try {
    const fresh = await recheck('导出')
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(exportReport(fresh.current, fresh.previous, scope), null, 2)], {
        type: 'application/json',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'report-' + id + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    data.value = undefined
    error.value = (e as Error).message
  }
}
</script>
<template>
  <div class="report">
    <header class="line">
      <RouterLink :to="back" class="icon-btn" aria-label="返回评测工作区"><ArrowLeft /></RouterLink>
      <h1>评测报告</h1>
      <button v-if="data && !fault && !blind && !labMode" class="action push" @click="download">
        <Download />导出当前范围
      </button>
    </header>
    <p role="alert" v-if="error">{{ error }}</p>
    <template v-if="data && task && view">
      <div class="line">
        <b
          >{{ blind ? '独立判断' : task.name }} ·
          {{ data.current.legacy ? '科研批次' : 'v' + task.version }}</b
        >
        <span
          >{{ task.generate ? '受约束生成 · ' : task.remote ? '证据审核 · ' : ''
          }}{{ task.target.label }} · r{{ task.target.revision }} · {{ task.policy }} ·
          {{ new Date(task.started).toLocaleString() }}</span
        >
        <RouterLink
          v-if="task.issueId && !blind"
          class="text-action"
          :to="{ path: issuesPath, query: { id: task.issueId } }"
          >返回问题单</RouterLink
        >
        <span v-if="task.frozen && !blind"
          >{{ task.frozen.object }} · {{ task.frozen.operation }} ·
          {{ task.frozen.count }} 份资料</span
        >
        <code>{{ task.id.slice(0, 8) }}</code>
      </div>
      <nav class="line">
        <button
          :aria-pressed="!fault && !labMode"
          @click="labMode ? (labs = []) : set({ tab: undefined })"
        >
          题目与指标
        </button>
        <button
          v-if="!blind && data.current.dataset.kind === '科研'"
          :aria-pressed="fault"
          @click="set({ tab: 'fault' })"
        >
          错误注入
        </button>
        <button v-if="!fault && labAvailable" :aria-pressed="labMode" @click="showLab">
          诊断对照 · 8 题
        </button>
        <button v-if="!fault" class="action push" :aria-pressed="blind" @click="toggleBlind">
          {{ blind ? '退出独立判断' : '先独立判断' }}
        </button>
      </nav>
      <FaultPairs :run="id" v-if="fault && data.current.dataset.kind === '科研'" />
      <template v-else>
        <p v-if="blind" class="running">
          独立判断练习 · 仅展示当次可见数据，选择判断后再核对。练习结果仅在当前详情保留。
        </p>
        <template v-if="!labMode">
          <div v-if="!view.progress.complete" class="running" role="status">
            {{ task.state }} · 已完成 {{ view.progress.done }} / {{ view.progress.planned }} 题 ·
            执行失败 {{ view.progress.failed }} 题。当前仅展示进度，不发布最终指标，不参与排名。
          </div>
          <div class="line">
            <select
              v-if="!blind"
              aria-label="同题对比"
              :value="other"
              @change="
                set({
                  other: value($event) || undefined,
                  change: undefined,
                  metric: undefined,
                  part: undefined,
                })
              "
            >
              <option value="">选择对照任务</option>
              <option v-for="v in data.choices" :key="v.id" :value="v.id">
                {{ v.name }} · {{ v.target.label }} · r{{ v.target.revision }} ·
                {{ new Date(v.started).toLocaleString() }} · {{ v.id.slice(0, 8) }}
              </option>
            </select>
            <select
              v-if="!blind"
              aria-label="题目范围"
              :value="scope.group || '全部'"
              @change="set({ group: value($event), metric: undefined, part: undefined })"
            >
              <option v-for="g in [...groups, '版本不符']" :key="g">{{ g }}</option>
            </select>
            <form
              v-if="!blind"
              class="line"
              @submit.prevent="
                set({ search: input.trim() || undefined, metric: undefined, part: undefined })
              "
            >
              <input
                v-model="input"
                placeholder="搜索题号或问题"
                aria-label="搜索题号或问题"
              /><button class="action">搜索</button>
            </form>
            <template v-for="(options, k) in filters" :key="k">
              <select
                v-if="
                  (!blind || k === 'result') &&
                  (k !== 'edition' || data.current.dataset.rows.some((r) => r.trial))
                "
                :aria-label="labels[k]"
                :value="scope[k]"
                @change="
                  set({ [k]: value($event) || undefined, metric: undefined, part: undefined })
                "
              >
                <option value="">{{ labels[k] }} · 全部</option>
                <option v-for="x in options" :key="x" :value="x">
                  {{ x === '失败' ? '执行失败' : x }}
                </option>
              </select>
            </template>
            <button class="text-action" @click="reset">清空筛选</button>
          </div>
          <template v-if="!blind"
            ><div v-if="data.previous" class="line tags">
              <span>对照 → 当前 · 全集</span>
              <button
                v-for="ch in changes"
                :key="ch"
                :aria-pressed="scope.change === ch"
                @click="
                  set({
                    change: scope.change === ch ? undefined : ch,
                    group: undefined,
                    edition: undefined,
                    result: undefined,
                    faultType: undefined,
                    progress: undefined,
                    search: undefined,
                    metric: undefined,
                    part: undefined,
                  })
                "
              >
                {{ ch === '修复' ? '已修复' : ch }}
                {{ pairs.filter((l) => l.change === ch).length }}
              </button>
            </div>
            <p
              v-if="
                view.lines.some(
                  (l) => l.now?.attempt?.output?.paper && !l.now.attempt.output.paper.verification,
                )
              "
              class="muted"
            >
              部分历史题目未采集三方核验明细。仅统计可核对的记录，缺失字段不补算。
            </p>
            <p class="muted">
              统计范围 · {{ scope.group || '全部' }} {{ scope.change }} {{ scope.search }}
              {{ scope.edition }} {{ scope.result }} {{ scope.faultType }} {{ scope.progress }} ·
              {{ view.lines.length }} 道题。<template v-if="view.progress.complete"
                >按当前任务统计，点击指标查看分母和逐题明细。执行失败
                {{ view.progress.failed }} 题。</template
              >
            </p>
            <Cohort
              v-if="
                view.progress.complete && data.current.dataset.kind === '科研' && cohortItems.length
              "
              :task="id"
              :items="cohortItems"
              :restore="returnState"
              @drill="drill"
            />
            <div v-if="view.cards.length" class="cards">
              <button
                v-for="card in view.cards"
                :key="card.metric"
                :disabled="!card.total"
                :title="card.definition"
                :class="{ risk: negative.includes(card.metric) && card.hits > 0 }"
                :aria-pressed="scope.metric === card.metric"
                @click="
                  set({
                    metric: card.metric,
                    part: negative.includes(card.metric) ? '命中' : undefined,
                  })
                "
              >
                <span>{{ displayMetric(card.metric) }}</span><b>{{ card.ratio }}</b>
                <progress
                  v-if="card.total && card.metric !== '系统补齐'"
                  :max="card.total"
                  :value="card.hits"
                />
              </button>
            </div>
            <div v-if="view.active" class="line tags">
              <b>{{ displayMetric(view.active.metric) }}</b>
              <button
                v-for="(part, i) in parts"
                :key="part"
                :aria-pressed="(scope.part || parts[0]) === part"
                @click="set({ part })"
              >
                {{ part }}
                {{ [view.active.total, view.active.hits, view.active.total - view.active.hits][i] }}
              </button>
              <button class="text-action push" @click="set({ metric: undefined, part: undefined })">
                返回题目
              </button>
            </div>
            <p class="muted" v-if="view.active">{{ view.active.definition }} 命中为分子。</p>
          </template>
          <p v-if="focus && !line" role="alert">当前范围内没有该题，或该记录已失效。</p>
          <p v-if="!view.entries.length" class="empty">
            当前范围暂无{{ view.active ? displayMetric(view.active.metric) : '匹配'
            }}{{ scope.part === '命中' ? '命中' : '' }}记录 · 已筛选 {{ view.lines.length }} 道题
          </p>
          <div v-else class="list" ref="entries">
            <button
              v-for="(entry, i) in view.entries"
              :key="i"
              class="entry"
              :data-id="blind ? '' : entry.id"
              :data-anchor="blind ? '' : entry.anchor || ''"
              @click="choose(entry.id, entry.anchor)"
            >
              <b>{{ shownId(entry.id) }}</b><span
                >{{
                  safeText(
                    blind
                      ? (view.visible.find((v) => v.id === entry.id)?.item.question.question ?? '')
                      : entry.label,
                  )
                }}
                <small class="tagsRow" v-if="!blind && !view.active">{{
                  subtitle(entry.id)
                }}</small></span
              >
              <span v-if="!blind && data.previous">{{
                view.visible.find((v) => v.id === entry.id)?.change
              }}</span>
              <strong
                v-if="!blind"
                :class="{
                  bad:
                    view.active && negative.includes(view.active.metric)
                      ? entry.hit === true
                      : entry.hit === false,
                }"
                >{{
                  view.active
                    ? entry.hit
                      ? '命中'
                      : '未命中'
                    : view.visible.find((v) => v.id === entry.id)?.now?.row.status || '无记录'
                }}</strong><ChevronRight :size="16" />
            </button>
          </div>
        </template>
        <template v-else>
          <div class="line">
            <b>隔离回放 · {{ nav.length }} 道题</b
            ><span class="muted">使用原任务的公开证据，不计入正式成绩</span>
            <button class="action push" :aria-pressed="!failedOnly" @click="failedOnly = false">
              全部 8 题
            </button>
            <button class="action" :aria-pressed="failedOnly" @click="failedOnly = true">
              未通过 7 题
            </button>
          </div>
          <Cohort
            v-if="!blind && labBase"
            :task="id"
            :items="[labBase]"
            :samples="cohortLabs"
            @drill="drill"
          />
          <div class="list" ref="entries">
            <button
              v-for="x in nav"
              :key="x.id"
              class="entry"
              :data-id="blind ? '' : x.id"
              @click="choose(x.id)"
            >
              <b>{{ shownId(x.id) }}</b><span>{{ safeText(labBase?.question.question ?? '') }}</span
              ><strong :class="{ bad: !blind && x.status === '未通过' }">{{ x.status }}</strong
              ><ChevronRight :size="16" />
            </button>
          </div>
        </template>
        <dialog
          v-if="line || sample"
          ref="modal"
          aria-label="逐题详情"
          :class="{ wide: data.previous && !blind && !labMode }"
          @cancel.prevent="closeDetail"
        >
          <div class="bar line">
            <template v-if="line && !blind">
              <RouterLink
                v-if="related"
                class="action"
                :to="{ path: issuesPath, query: { id: related, library: task.target.library } }"
                >查看关联问题 ↗</RouterLink
              >
              <RouterLink
                v-else-if="
                  ['a', 'editor'].includes(session.role) &&
                  line.now?.attempt &&
                  task.state === '已完成' &&
                  ['未通过', '失败'].includes(line.now.row.status)
                "
                class="text-action"
                :to="{
                  path: issuesPath,
                  query: {
                    ...reportFilters(route.query),
                    library: route.query.library,
                    app: route.query.app,
                    run: task.id,
                    row: line.id,
                    ref: line.now.attempt.id,
                  },
                }"
                >跟踪问题</RouterLink
              >
              <button
                v-if="
                  line.id === 'B01' &&
                  line.now?.question.trial &&
                  line.now.row.status === '通过' &&
                  !task.remote &&
                  !task.issueId &&
                  !task.source &&
                  !data.current.legacy &&
                  task.state === '已完成' &&
                  task.rules.includes('引用') &&
                  !task.rules.includes('人工评审') &&
                  ['a', 'editor'].includes(session.role)
                "
                class="action primary"
                :disabled="creating"
                @click="exercise"
              >
                演练 E1 错引
              </button>
            </template>
            <b>{{ shownId(rowId) }} · {{ index + 1 }} / {{ nav.length }}</b>
            <select
              class="jump"
              aria-label="切换题号"
              :value="index"
              @change="choose(nav[Number(value($event))].id)"
            >
              <option v-for="(x, j) in nav" :key="x.id" :value="j">
                {{ shownId(x.id) }} · {{ x.status }}
              </option>
            </select>
            <button class="action" :disabled="index === 0" @click="move(-1)">
              <ChevronLeft />上一题
            </button>
            <button class="action" :disabled="index + 1 === nav.length" @click="move(1)">
              下一题<ChevronRight />
            </button>
            <button class="text-action push" @click="toggleBlind">
              {{ blind ? '显示诊断' : '隐藏诊断' }}</button><button
              v-if="!blind && !labMode"
              class="text-action"
              @click="copy"
            >
              <Link2 :size="15" />复制链接
            </button>
            <button class="icon-btn" aria-label="关闭详情" @click="closeDetail"><X /></button>
          </div>
          <div class="workspace" :class="{ pair: data.previous && !labMode && !blind }">
            <aside class="picker" aria-label="当前筛选结果">
              <b>当前范围 · {{ nav.length }} 题</b>
              <button
                v-for="x in nav"
                :key="x.id"
                :aria-current="x.id === rowId"
                @click="choose(x.id)"
              >
                <b>{{ shownId(x.id) }}</b><small>{{ x.status }}</small>
              </button>
            </aside>
            <div class="content">
              <CaseSnapshot
                v-if="sample && labBase"
                :key="sample.id + blind"
                :item="labBase"
                :sample="sample"
                :start-step="blind ? undefined : sampleStep"
                :related="
                  data.drillLinks.find(
                    (x) => x.sample === sample?.id && x.ref === labBase?.attempt?.id,
                  )?.id
                "
                :blind="blind"
                :display-id="shownId(rowId)"
              />
              <template v-else-if="line">
                <p class="muted" v-if="info && !blind">{{ info }}</p>
                <p v-if="task.exercise && !blind" class="running">
                  模拟故障 · 只将 E1
                  换成预印本，保留原任务与另两条引用。点击「跟踪问题」登记并复测。
                </p>
                <div v-if="data.previous && !blind" class="diff">
                  {{ line.change }} · 变化项 {{ delta(line).join('、') || '无' }}。<template
                    v-if="line.change === '不可比'"
                    >请核对两次题目、评分规则及完成状态。</template
                  >
                  <p>{{ executionDifference(line) }}</p>
                </div>
                <div class="columns">
                  <section v-if="data.previous && !blind">
                    <h2>对照任务</h2>
                    <CaseSnapshot v-if="line.old" :item="line.old" />
                    <p v-else>对照任务缺少该题</p>
                  </section>
                  <section>
                    <h2 v-if="data.previous && !blind">当前任务</h2>
                    <CaseSnapshot
                      v-if="line.now"
                      :key="rowId + String(blind)"
                      :item="line.now"
                      :start-step="blind ? undefined : stageNumber"
                      :anchor="blind || stageNumber ? undefined : anchor"
                      :blind="blind"
                      :display-id="shownId(rowId)"
                      :related="related"
                    />
                    <p v-else>当前任务缺少该题</p>
                  </section>
                </div>
              </template>
            </div>
          </div>
        </dialog>
      </template>
    </template>
  </div>
</template>
<style scoped>
.report {
  max-width: 1260px;
  margin: auto;
  padding: 26px;
  display: grid;
  gap: 18px;
  grid-template-columns: minmax(0, 1fr);
}
.line {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
h1 {
  font-size: 22px;
  line-height: 32px;
}
h2 {
  font-size: 15px;
  margin-bottom: 12px;
  color: var(--accent);
}
.push {
  margin-left: auto;
}
nav {
  border-bottom: 1px solid var(--line);
}
nav button {
  padding: 8px 4px 13px;
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  border-color: var(--accent);
  font-weight: 600;
  color: var(--accent);
}
input,
select {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 7px 10px;
  background: white;
  max-width: 100%;
}
.tags button:not(.text-action) {
  border: 1px solid var(--line);
  border-radius: 18px;
  padding: 5px 12px;
}
.cards {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
}
.running {
  padding: 12px 16px;
  border-radius: 9px;
  background: #eef5ff;
}
.cards button.risk b {
  color: #b34223;
}
.cards button.risk progress {
  accent-color: #b34223;
}
@media (max-width: 1150px) {
  .cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 650px) {
  .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.cards button {
  border: 1px solid var(--line);
  padding: 14px;
  border-radius: 12px;
  text-align: left;
  display: grid;
  gap: 12px;
}
.cards button b {
  font-size: 23px;
  line-height: 28px;
  font-variant-numeric: tabular-nums;
}
.cards button:hover,
.cards button[aria-pressed='true'],
.tags button[aria-pressed='true'] {
  background: #f2f6fd;
  border-color: var(--accent);
  color: var(--accent);
}
progress {
  width: 100%;
  height: 6px;
  accent-color: var(--accent);
}
.muted,
.cards span,
code {
  color: var(--secondary);
  font-size: 13px;
}
.list {
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
}
.entry {
  display: flex;
  width: 100%;
  align-items: center;
  text-align: left;
  padding: 13px 16px;
  gap: 12px;
}
.entry + .entry {
  border-top: 1px solid var(--line);
}
.entry:hover {
  background: #f6f8fc;
}
.entry b {
  min-width: 55px;
  max-width: 25%;
  color: var(--accent);
  overflow-wrap: anywhere;
}
.entry span:first-of-type {
  flex: 1;
  overflow-wrap: anywhere;
}
.entry strong {
  color: #17624b;
  white-space: nowrap;
}
.entry strong.bad,
[role='alert'] {
  color: #ac3030;
}
.empty,
.diff {
  padding: 20px;
  background: var(--aside);
  border-radius: 12px;
}
.tagsRow {
  display: block;
  margin-top: 4px;
  color: var(--secondary);
  font-size: 12px;
}
dialog {
  border: 0;
  color: var(--ink);
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  width: min(1320px, 100%);
  max-width: 100%;
  height: 100%;
  max-height: 100%;
  padding: 0 22px 36px;
  overflow: auto;
}
dialog.wide {
  width: min(1200px, 100%);
}
dialog::backdrop {
  background: #0f1f3960;
}
.bar {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 16px 0;
  background: white;
  border-bottom: 1px solid var(--line);
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  margin: 18px 0;
}
.wide .columns {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@media (max-width: 760px) {
  .report {
    padding: 14px;
  }
  .wide .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .entry {
    gap: 6px;
    padding: 10px;
  }
  .bar {
    gap: 6px;
  }
}
.workspace {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr);
  gap: 20px;
}
.picker {
  position: sticky;
  top: calc(var(--bar-height, 70px) + 12px);
  max-height: calc(100dvh - 108px);
  overflow: auto;
  align-self: start;
  font-size: 13px;
  padding: 18px 0;
}
.picker > b {
  display: block;
  padding: 0 10px 10px;
}
.picker button {
  width: 100%;
  display: flex;
  justify-content: space-between;
  padding: 11px 10px;
  gap: 6px;
  border-radius: 7px;
  overflow-wrap: anywhere;
}
.picker small {
  white-space: nowrap;
  color: var(--secondary);
}
.picker button:hover,
button[aria-current='true'],
.line button[aria-pressed='true'] {
  color: var(--accent);
  background: #eef4ff;
}
.jump,
.pair .picker {
  display: none;
}
.pair {
  grid-template-columns: minmax(0, 1fr);
}
.content,
.columns > section {
  min-width: 0;
}
@media (max-width: 1000px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .picker {
    display: none;
  }
  .jump {
    display: inline-block;
    max-width: 124px;
  }
  .bar {
    padding: 8px 0;
  }
  .bar button,
  .bar select {
    font-size: 12px;
    min-height: 32px;
    padding: 4px 7px;
  }
  dialog {
    padding: 0 12px 24px;
  }
}
</style>
