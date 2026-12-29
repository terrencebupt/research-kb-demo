<script setup lang="ts">
import { computed, ref, shallowRef, watch, nextTick, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Link2, X } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { readReport } from '../../application/evaluations'
import {
  selectReport,
  exportReport,
  changes,
  compare,
  delta,
  executionDifference,
  groups,
  parts,
  type Scope,
} from '../../domain/evaluationReport'
import CaseSnapshot from './CaseSnapshot.vue'
import FaultPairs from './FaultPairs.vue'
const session = useSession(),
  route = useRoute(),
  router = useRouter()
const id = String(route.params.run)
const str = (key: string) => (typeof route.query[key] === 'string' ? String(route.query[key]) : '')
const other = str('other'),
  focus = str('case'),
  anchor = str('anchor')
const scope: Scope = {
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
const line = computed(() => view.value?.visible.find((l) => l.id === focus))
const index = computed(() => view.value?.visible.findIndex((l) => l.id === focus) ?? -1)
const pairs = computed(() =>
  data.value?.previous ? compare(data.value.current, data.value.previous) : [],
)
const fault = str('tab') === 'fault'
const modal = ref<HTMLDialogElement>()
const error = ref(''),
  info = ref('')
let version = 0
onBeforeUnmount(() => {
  version++
})
async function load() {
  const seq = ++version
  data.value = undefined
  error.value = ''
  if (!session.data) return
  try {
    const result = await readReport(session.data.context, id, other)
    if (seq !== version) return
    data.value = result
    await nextTick()
    if (focus && line.value) {
      modal.value?.showModal()
      modal.value?.querySelector('.focused')?.scrollIntoView({ block: 'center' })
    }
  } catch (e) {
    if (seq === version) error.value = (e as Error).message
  }
}
watch(
  () =>
    JSON.stringify([
      session.data?.context,
      session.data?.knowledge.accessRevision,
      session.data?.knowledge.libraries.map((l) => [l.id, l.level, l.revision, l.state]),
      session.data?.agents.map((a) => [a.id, a.level, a.version]),
    ]),
  load,
  { immediate: true },
)
function set(query: Record<string, string | undefined>) {
  return router.replace({
    path: route.path,
    query: { ...route.query, case: undefined, anchor: undefined, ...query },
  })
}
function reset() {
  return set({
    group: undefined,
    search: undefined,
    change: undefined,
    part: undefined,
    metric: undefined,
    tab: undefined,
  })
}
const value = (e: Event) => (e.target as HTMLSelectElement).value
function move(n: number) {
  const l = view.value?.visible[index.value + n]
  if (l) return set({ case: l.id })
}
async function copy() {
  try {
    const q = { ...route.query }
    // A shared locator contains identifiers, never free-text queries.
    delete q.search
    await navigator.clipboard.writeText(
      new URL(router.resolve({ path: route.path, query: q }).href, location.href).href,
    )
    info.value = '已复制，需在有权限的原浏览器中打开'
  } catch {
    info.value = '请复制地址栏中的链接'
  }
}
async function download() {
  try {
    const old = data.value!
    const fresh = await readReport(session.data!.context, id, other)
    if (
      old !== data.value ||
      fresh.current.task.revision !== old.current.task.revision ||
      fresh.previous?.task.revision !== old.previous?.task.revision
    )
      throw Error('任务已更新，请刷新后导出')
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
      <RouterLink to="/agent/evaluations" class="icon-btn" aria-label="返回评测工作区"
        ><ArrowLeft
      /></RouterLink>
      <h1>评测报告</h1>
      <button v-if="data && !fault" class="action push" @click="download">
        <Download />导出当前范围
      </button>
    </header>
    <p role="alert" v-if="error">{{ error }}</p>
    <template v-if="data && task && view">
      <div class="line">
        <b>{{ task.name }} · {{ data.current.legacy ? '科研批次' : 'v' + task.version }}</b>
        <span
          >{{ task.target.label }} · r{{ task.target.revision }} · {{ task.policy }} ·
          {{ new Date(task.started).toLocaleString() }}</span
        >
        <RouterLink
          v-if="task.issueId"
          class="text-action"
          :to="{ path: '/agent/evaluations/issues', query: { id: task.issueId } }"
          >返回问题单</RouterLink
        >
        <code>{{ task.id.slice(0, 8) }}</code>
      </div>
      <nav class="line">
        <button :aria-pressed="!fault" @click="set({ tab: undefined })">题目与指标</button>
        <button
          v-if="data.current.dataset.kind === '科研'"
          :aria-pressed="fault"
          @click="set({ tab: 'fault' })"
        >
          错误注入
        </button>
      </nav>
      <FaultPairs v-if="fault && data.current.dataset.kind === '科研'" />
      <template v-else>
        <div class="line">
          <select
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
              {{ v.name }} · {{ new Date(v.started).toLocaleString() }} · {{ v.id.slice(0, 8) }}
            </option>
          </select>
          <select
            aria-label="题目范围"
            :value="scope.group || '全部'"
            @change="set({ group: value($event), metric: undefined, part: undefined })"
          >
            <option v-for="g in [...groups, '版本不符']" :key="g">{{ g }}</option>
          </select>
          <form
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
          <button class="text-action" @click="reset">清空筛选</button>
        </div>
        <div v-if="data.previous" class="line tags">
          <span>对照 → 当前 · 全集</span>
          <button
            v-for="ch in changes"
            :key="ch"
            :aria-pressed="scope.change === ch"
            @click="
              set({
                change: scope.change === ch ? undefined : ch,
                group: undefined,
                search: undefined,
                metric: undefined,
                part: undefined,
              })
            "
          >
            {{ ch }} {{ pairs.filter((l) => l.change === ch).length }}
          </button>
        </div>
        <p
          v-if="
            view.lines.some(
              (l) => l.now?.attempt?.output?.paper && !l.now.attempt.output.paper.proofs,
            )
          "
          class="muted"
        >
          部分历史题目未保存逐条标注。仅统计可核对的明细，未采集的项目显示未测。
        </p>
        <p class="muted">
          统计范围 · {{ scope.group || '全部' }} {{ scope.change }} {{ scope.search }} ·
          {{ view.lines.length }} 道题。指标按当前任务统计，未执行项不计入已测分母。
        </p>
        <div class="cards">
          <button
            v-for="card in view.cards"
            :key="card.metric"
            :disabled="!card.total"
            :aria-pressed="scope.metric === card.metric"
            @click="
              set({ metric: card.metric, part: card.metric === '版本不符' ? '命中' : undefined })
            "
          >
            <span>{{ card.metric }}</span><b>{{ card.ratio }}</b>
            <progress v-if="card.total" :max="card.total" :value="card.hits" />
          </button>
        </div>
        <div v-if="view.active" class="line tags">
          <b>{{ view.active.metric }}</b>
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
        <p class="muted" v-if="view.active">
          分母为当前范围内的全部已测对象，命中为分子。{{
            view.active.metric === '版本不符' ? '命中表示版本不符。' : ''
          }}{{
            data.current.dataset.kind === '科研' && view.active.metric === '引用正确'
              ? '同一版本同一指标的分组计数按一个观点统计。'
              : ''
          }}
        </p>
        <p v-if="focus && !line" role="alert">当前范围内没有该题，或该记录已失效。</p>
        <p v-if="!view.entries.length" class="empty">
          当前范围暂无{{ view.active?.metric || '匹配'
          }}{{ scope.part === '命中' ? '命中' : '' }}记录 · 已筛选 {{ view.lines.length }} 道题
        </p>
        <div v-else class="list">
          <button
            v-for="(entry, i) in view.entries"
            :key="i"
            class="entry"
            :data-id="entry.id"
            @click="set({ case: entry.id, anchor: entry.anchor })"
          >
            <b>{{ entry.id }}</b><span>{{ entry.label }}</span>
            <span v-if="data.previous">{{
              view.visible.find((v) => v.id === entry.id)?.change
            }}</span>
            <strong :class="{ bad: entry.hit === false }">{{
              view.active
                ? entry.hit
                  ? '命中'
                  : '未命中'
                : view.visible.find((v) => v.id === entry.id)?.now?.row.status || '无记录'
            }}</strong><ChevronRight :size="16" />
          </button>
        </div>
        <dialog
          v-if="line"
          ref="modal"
          aria-label="逐题详情"
          :class="{ wide: data.previous }"
          @cancel.prevent="set({})"
        >
          <div class="bar line">
            <RouterLink
              v-if="
                ['a', 'editor'].includes(session.role) &&
                line.now?.attempt &&
                task.state === '已完成' &&
                ['未通过', '失败'].includes(line.now.row.status)
              "
              class="text-action"
              :to="{
                path: '/agent/evaluations/issues',
                query: { run: task.id, row: line.id, ref: line.now.attempt.id },
              }"
              >跟踪问题</RouterLink
            >
            <b>{{ line.id }} · {{ index + 1 }} / {{ view.visible.length }}</b>
            <button class="action" :disabled="index === 0" @click="move(-1)">
              <ChevronLeft />上一题
            </button>
            <button class="action" :disabled="index + 1 === view.visible.length" @click="move(1)">
              下一题<ChevronRight />
            </button>
            <button class="text-action push" @click="copy"><Link2 :size="15" />复制链接</button>
            <button class="icon-btn" aria-label="关闭详情" @click="set({})"><X /></button>
          </div>
          <p class="muted" v-if="info">{{ info }}</p>
          <div v-if="data.previous" class="diff">
            {{ line.change }} · 变化项 {{ delta(line).join('、') || '无' }}。<template
              v-if="line.change === '不可比'"
              >请核对两次题目、评分规则及完成状态。</template
            >
            <p>{{ executionDifference(line) }}</p>
          </div>
          <div class="columns">
            <section v-if="data.previous">
              <h2>对照任务</h2>
              <CaseSnapshot v-if="line.old" :item="line.old" />
              <p v-else>对照任务缺少该题</p>
            </section>
            <section>
              <h2 v-if="data.previous">当前任务</h2>
              <CaseSnapshot v-if="line.now" :item="line.now" :anchor="anchor" />
              <p v-else>当前任务缺少该题</p>
            </section>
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
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 10px;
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
dialog {
  border: 0;
  color: var(--ink);
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  width: min(720px, 100%);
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
</style>
