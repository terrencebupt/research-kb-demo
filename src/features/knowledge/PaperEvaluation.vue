<script setup lang="ts">
import { archiveBatches } from '../../application/evaluations'
import FaultPairs from '../evaluations/FaultPairs.vue'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { isPages } from '../../infra/paths'
import { computed, ref, shallowRef, onBeforeUnmount, watch } from 'vue'
import { Play, Pause, Download, RefreshCw, Search, ChevronRight } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { readBatches, beginBatch, nextTrial, type Batch } from '../../application/paperBench'
import type { LibraryView } from '../../domain/knowledge'
import { bench, previousBad, expected, totals, editionId } from '../../domain/paperBench'
import { historyNotes } from '../../domain/paperHistory'
import { supplement } from '../../domain/supplement'
import archived from '../../../docs/research/p6-results.json'
import PaperAnswer from './PaperAnswer.vue'
import { usePapers } from './usePapers'
import { presetName, presetId } from '../../application/researchPreset'
import { publicTrial } from '../../application/paperTracking'
import { policy } from '../../domain/paperBench'
import type { Sample } from '../../domain/paperAudit'
import type { Shelf } from '../../domain/paperQA'
import EvaluationDesk from './EvaluationDesk.vue'
import { useRouter } from 'vue-router'
const props = defineProps<{
  library?: LibraryView
  preset?: Shelf
  embedded?: boolean
  sample?: Sample
}>()
const emit = defineEmits<{ back: [] }>()
const router = useRouter()
const focus = shallowRef<Sample | undefined>(props.sample)
function chat() {
  if (props.embedded) emit('back')
  else router.push({ path: '/knowledge/assistant', query: { library: props.library?.id } })
}
function firstFailed() {
  search.value = ''
  filter.value = '未通过'
  detail.value = rows.value.find((r) => !r.pass)?.id || ''
}
function showResult(id: string) {
  filter.value = '全部'
  search.value = ''
  detail.value = id
}
function inspectRow() {
  if (!selected.value || !selection.value || !run.value) return
  focus.value = {
    question: selection.value.question,
    row: selected.value,
    answer: selected.value.answer,
    batch: props.preset ? undefined : run.value.id,
    remote: run.value.remote,
  }
  tab.value = tabs[3]
}
const s = useSession(),
  { shelf: loaded, error } = usePapers(props)
const shelf = computed(() => props.preset || loaded.value)
const base = computed(() => '/knowledge/' + (props.library?.id || presetId))
const tabs = [props.preset ? '示范库回归' : '入库评测', '实测对照', '错误注入', 'Bad Case 跟踪']
const tab = ref(tabs[props.sample ? 3 : 0]),
  group = ref('完整回归 · 70'),
  remote = ref(false),
  search = ref(''),
  filter = ref('全部'),
  detail = ref(''),
  message = ref('')
const runs = shallowRef<Batch[]>([]),
  current = ref(''),
  active = shallowRef<AbortController>()
const run = computed(() => runs.value.find((b) => b.id === current.value))
const rows = computed(() => run.value?.rows || [])
const comparison = computed(() => {
  if (filter.value !== '全部' || search.value) return
  const b = run.value
  if (!b || b.rows.length !== b.ids.length) return
  const before = runs.value.find(
    (v) =>
      v.started < b.started &&
      v.remote === b.remote &&
      v.rows.length === v.ids.length &&
      v.ids.length === b.ids.length &&
      v.ids.every((id) => b.ids.includes(id)),
  )
  if (!before) return
  const prev = new Map(before.rows.map((r) => [r.id, r]))
  return {
    before,
    old: totals(before.rows),
    fixed: b.rows.filter((r) => r.pass && !prev.get(r.id)?.pass),
    newFailures: b.rows.filter((r) => !r.pass && prev.get(r.id)?.pass),
  }
})
function demoBatch(ids: string[]): Batch {
  const ctx = s.data!.context
  return {
    id: crypto.randomUUID(),
    started: Date.now(),
    ids,
    policy,
    owner: ctx.role,
    library: presetId,
    revision: props.preset!.revision,
    access: 0,
    remote: false,
    sources: props.preset!.editions.map((e) => ({
      item: e.id,
      v: e.n,
      kind: e.fields.kind,
      hash: e.fingerprint!,
      extraction: e.extractionId,
    })),
    rows: ids.map((id) => publicTrial(props.preset!, id)),
  }
}
const adjudicated = computed(() =>
  shelf.value ? filtered.value.filter((r) => supplement(shelf.value!, r)).map((r) => r.id) : [],
)
const filtered = computed(() => rows.value.filter((r) => visible.value.some((v) => v.id === r.id)))
const stats = computed(() => totals(filtered.value))
const saving = ref(false)
async function report(metric?: string, other?: Batch, question?: string) {
  if (!s.data || !run.value || saving.value || active.value) return
  saving.value = true
  const b = run.value
  try {
    await archiveBatches(s.data.context, other ? [b, other] : [b])
    await router.push({
      path: '/agent/evaluations/report/' + b.id,
      query: {
        metric: metric === '回答通过' ? '题目通过' : metric,
        part: metric === '版本不符' ? '命中' : undefined,
        search: search.value || undefined,
        group: filter.value,
        other: other?.id,
        case: question,
      },
    })
  } catch (e) {
    message.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

const unknownTokens = computed(() =>
  filtered.value.some((r) => {
    const request = (r.answer?.execution ?? r.failureTrace)?.request
    return request
      ? request.upstream !== '未调用' && request.tokens === undefined
      : r.called && !r.answer?.tokens
  }),
)
const ids = computed(() =>
  bench
    .filter((c) =>
      group.value.startsWith('原始')
        ? c.original
        : group.value.startsWith('扩展')
          ? !c.original
          : group.value.startsWith('历史')
            ? previousBad.includes(c.id)
            : true,
    )
    .map((c) => c.id),
)
const selection = computed(() => bench.find((c) => c.id === detail.value))
const selected = computed(() => rows.value.find((r) => r.id === detail.value))
const postmortem = computed(() => historyNotes.find((x) => x.id === detail.value))
function oldCases() {
  filter.value = '历史 8 题'
  search.value = ''
  detail.value = previousBad[0]
}
const history = computed(() => archived.rows.find((r) => r.id === detail.value))
const inventory = computed(() => new Set(shelf.value?.editions.map(editionId).filter(Boolean)))
const missing = computed(() =>
  Object.entries({
    'A.pre.v1': '四药预印本',
    'A.journal': '四药正式版',
    'B.pre.v1': '穿心莲初稿',
    'B.journal': '穿心莲正式版',
    'B.pre.v3': '穿心莲修订稿',
    'B.notice.v2': '撤回声明',
  })
    .filter(([id]) => !inventory.value.has(id))
    .map(([, name]) => name),
)
const results = computed(
  () => new Map((tab.value === tabs[1] ? archived.rows : rows.value).map((r) => [r.id, r])),
)
const visible = computed(() =>
  bench.filter((c) => {
    if (tab.value === tabs[0] && !(run.value?.ids || ids.value).includes(c.id)) return false
    if (!(c.id + c.question).toLowerCase().includes(search.value.toLowerCase())) return false
    const r = results.value.get(c.id)
    return (
      filter.value === '全部' ||
      (filter.value === '未通过' && r && !r.pass) ||
      (filter.value === '版本不符' && r?.wrongVersion) ||
      (filter.value === '历史 8 题' && previousBad.includes(c.id)) ||
      (filter.value === '模型漏选' &&
        r &&
        ('rawMissing' in r ? r.rawMissing.length : r.restored.length))
    )
  }),
)
const ratio = (n: number, d: number) => (d ? n + '/' + d : '未测')
const time = (n: number) => new Date(n).toLocaleString('zh-CN', { hour12: false })
let ticket = 0
async function load() {
  const rev = ++ticket
  if (!s.data || !shelf.value) return
  try {
    if (props.preset) {
      if (tab.value === tabs[3]) return
      if (!runs.value.length) {
        const b = demoBatch(bench.map((c) => c.id))
        runs.value = [b]
        current.value = b.id
      }
      return
    }
    const data = await readBatches(s.data.context, props.library?.id || presetId)
    if (rev !== ticket) return
    runs.value = data
    if (!run.value) current.value = data[0]?.id || ''
  } catch (e) {
    if (rev === ticket) {
      runs.value = []
      message.value = (e as Error).message
    }
  }
}
function reset() {
  ticket++
  active.value?.abort()
  current.value = detail.value = message.value = ''
  runs.value = []
}
watch(
  shelf,
  (_, old) => {
    if (old) focus.value = undefined
    reset()
    void load()
  },
  { immediate: true, flush: 'sync' },
)
watch(tab, () => {
  if (tab.value === tabs[0] && !runs.value.length && props.preset) void load()
  detail.value = search.value = ''
  filter.value = '全部'
})
onBeforeUnmount(reset)
async function start(set?: string[], resume = false) {
  if (active.value || !s.data || !shelf.value || !inventory.value.size) return
  const ctrl = new AbortController(),
    ctx = s.data.context,
    lib = props.library?.id || presetId
  active.value = ctrl
  message.value = search.value = ''
  detail.value = set?.length === 1 ? set[0] : ''
  filter.value = '全部'
  try {
    if (props.preset) {
      const b = demoBatch(set || ids.value)
      runs.value = [b, ...runs.value].slice(0, 10)
      current.value = b.id
      return
    }
    let b = resume ? run.value : await beginBatch(ctx, lib, set || ids.value, remote.value)
    if (!b || ctrl.signal.aborted) return
    current.value = b.id
    const update = () => {
      runs.value = [b!, ...runs.value.filter((v) => v.id !== b!.id)]
    }
    update()
    while (b.rows.length < b.ids.length) {
      const row = await nextTrial(ctx, lib, b.id, b.rows.length, ctrl.signal)
      if (ctrl.signal.aborted) return
      b = { ...b, rows: [...b.rows, row] }
      update()
      if (b.rows.slice(-3).length === 3 && b.rows.slice(-3).every((v) => v.failed)) {
        message.value = '连续三题失败，已暂停。请检查模型服务后继续。'
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  } catch (e) {
    if (!ctrl.signal.aborted) {
      message.value = (e as Error).message
      runs.value = []
    }
  } finally {
    active.value = undefined
    if (!ctrl.signal.aborted) await load()
  }
}
async function download() {
  if (!s.data || !run.value) return
  try {
    const b = props.preset
      ? run.value
      : (await readBatches(s.data.context, props.library?.id || presetId)).find(
          (v) => v.id === current.value,
        )
    if (!b) throw Error('记录已失效')
    const scoped = b.rows.filter((r) => visible.value.some((c) => c.id === r.id))
    const data = {
      filter: filter.value,
      search: search.value,
      policy: b.policy,
      id: b.id,
      started: b.started,
      remote: b.remote,
      planned: b.ids.length,
      revision: b.revision,
      sources: b.sources.map(({ hash, v, kind }) => ({ hash, v, kind })),
      totals: { ...totals(scoped), tokenUsageIncomplete: unknownTokens.value },
      postHoc: { revision: 'P12.1', verifiedOptional: adjudicated.value },
      rows: scoped.map(({ answer, ...r }) => ({
        ...r,
        model: answer?.model,
        execution: answer?.execution,
        tokens: answer?.execution ? answer.execution.request?.tokens : answer?.tokens,
        elapsed: answer?.elapsed,
        selected: answer?.selected,
        pages: answer?.facts.map((f) => f.source.page),
      })),
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = 'evaluation-' + b.id + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    message.value = (e as Error).message
  }
}
</script>
<template>
  <section class="inner stack center" :class="{ embedded }">
    <div class="line">
      <div>
        <h1>科研评测中心</h1>
        <p class="caption">
          {{ library?.name || presetName }} · 按研究、稿别、指标与原文位置核验每个观点
        </p>
      </div>
      <RouterLink
        v-if="!active"
        class="action"
        :to="{ path: '/agent/evaluations', query: { library: library?.id || presetId } }"
        >通用评测</RouterLink
      >
      <button class="action push" @click="chat" :disabled="!!active">
        {{ embedded ? '返回科研助手' : '对话工作区' }}
      </button>
      <RouterLink v-if="library" class="action" :to="base + '/debug?mode=papers'"
        >科研问答</RouterLink
      >
      <RouterLink v-if="library" class="action" :to="base + '/papers'">论文版本</RouterLink>
    </div>
    <nav>
      <button
        v-for="name in tabs"
        :key="name"
        :aria-pressed="name === tab"
        @click="tab = name"
        :disabled="!!active"
      >
        {{ name }}
      </button>
    </nav>
    <template v-if="tab === tabs[3]">
      <EvaluationDesk
        v-if="shelf"
        :key="
          [s.role, s.data?.context.session, s.data?.knowledge.accessRevision, shelf.revision].join(
            '/',
          )
        "
        :shelf="shelf"
        :library="library?.id"
        :initial="focus"
        @updated="load"
        @chat="chat"
      />
      <p v-else>{{ error || '正在核对评测权限…' }}</p>
    </template>
    <template v-else-if="tab === tabs[0]">
      <div class="line">
        <select
          v-model="group"
          aria-label="评测题集"
          :disabled="!!active"
          @change="current = detail = ''"
        >
          <option
            v-for="g in ['完整回归 · 70', '原始题集 · 20', '扩展题集 · 50', '历史错题 · 8']"
            :key="g"
          >
            {{ g }}
          </option>
        </select>
        <select v-if="library" v-model="remote" aria-label="评测模式" :disabled="!!active">
          <option :value="false">本地核验</option>
          <option v-if="!isPages" :value="true">DeepSeek 实测</option>
        </select>
        <button v-if="!active" class="action primary" :disabled="!inventory.size" @click="start()">
          <Play />开始评测 · {{ ids.length }} 题
        </button>
        <button v-else class="action" @click="active.abort()"><Pause />暂停评测</button>
        <span class="push caption"
          >{{ preset ? '预置摘录' : '回归原件' }} {{ inventory.size }}/6 · 库内可用
          {{ shelf?.editions.length || 0 }} 份</span
        >
      </div>
      <div v-if="remote" class="warn">
        将问题、候选观点和必要原文摘录发送至 DeepSeek，按实际调用计费。请确认允许外发。
      </div>
      <div v-if="missing.length" class="warn">
        未匹配{{ missing.join('、') }}。按原件指纹核对，缺失题仍计入分母。<RouterLink
          :to="base + '/papers'"
          >核对原件与关联</RouterLink
        >
        · <RouterLink to="/knowledge/research">查看公开案例</RouterLink>
      </div>
      <div v-if="error || message" role="alert" class="warn">{{ error || message }}</div>
      <div class="line">
        <select v-model="current" aria-label="评测记录" :disabled="!!active" @change="detail = ''">
          <option value="">题集预览</option>
          <option v-for="b in runs" :key="b.id" :value="b.id">
            {{ time(b.started) }} · {{ b.remote ? 'DeepSeek' : '本地' }} · {{ b.rows.length }}/{{
              b.ids.length
            }}
          </option>
        </select>
        <template v-if="run"
          ><span class="caption"
            >{{ stats.called }} 次请求 · {{ stats.failed }} 次失败 ·
            {{
              unknownTokens
                ? stats.tokens
                  ? '已知 ' + stats.tokens + ' tokens，部分缺失'
                  : '用量未上报'
                : stats.tokens + ' tokens'
            }}</span
          >
          <button
            v-if="!active && run.rows.length < run.ids.length"
            :disabled="run.remote !== remote"
            class="action"
            @click="start(undefined, true)"
          >
            继续{{ run.remote ? ' DeepSeek' : '本地' }}评测
          </button>
          <button
            class="action push"
            :disabled="!!active || saving || run.rows.length !== run.ids.length"
            @click="report()"
          >
            查看评测报告
          </button>
          <button class="action" :disabled="!!active" @click="download">
            <Download />导出指标
          </button>
        </template>
      </div>
      <progress
        v-if="run && run.rows.length < run.ids.length"
        :value="run.rows.length"
        :max="run.ids.length"
      />
      <div class="metrics">
        <button
          v-for="(val, key) in {
            回答通过: ratio(stats.passed, stats.n),
            观点覆盖: ratio(stats.covered, stats.required),
            引用正确: ratio(stats.correct, stats.cited),
            差异完整: ratio(stats.change, stats.positive),
            版本不符: ratio(stats.wrong, stats.n),
            原文落点: ratio(stats.landed, stats.links),
          }"
          :key="key"
          :disabled="
            !run || !!active || saving || run.rows.length !== run.ids.length || val === '未测'
          "
          @click="report(key)"
        >
          <span>{{ key }}</span><b>{{ val }}</b>
        </button>
      </div>
      <div v-if="adjudicated.length" class="delta">
        <b>事后补标 P12.1</b> · {{ adjudicated.join('、') }} 的可选 aRR 已按原文另核。补标口径通过
        {{ stats.passed + adjudicated.length }}/{{ stats.n }}，引用
        {{ stats.correct + adjudicated.length }}/{{
          stats.cited
        }}。上方保留冻结评分，补标不计作模型提升。
        <button class="text-action" @click="showResult(adjudicated[0])">查看依据</button>
      </div>
      <p v-if="run && stats.n" class="caption">
        差异类型判对 {{ ratio(stats.detected, stats.positive) }} · 无变化误报
        {{ ratio(stats.falseAlerts, stats.unchanged) }} · 模型漏选后补齐 {{ stats.supplemented }} 题
        <template v-if="!preset && stats.p50 !== null">
          · 单题耗时中位数 {{ stats.p50 }} ms · P95 {{ stats.p95 }} ms</template
        >
      </p>
      <p class="caption">
        <template v-if="preset"
          >基于公开摘录即时运行，不调用模型。本次保留最近 10 批。原文落点检查链接与页码，PDF
          内容可在详情核验。</template
        >
        <template v-else
          >仅统计已完成题目，失败计入分母。记录按当前身份和库修订隔离。切换页面后可选择同一模式继续未完成批次。</template
        >
      </p>
    </template>
    <div v-if="comparison && tab === tabs[0]" class="delta">
      <b>同题对比</b> {{ time(comparison.before.started) }} → 当前批次　通过
      {{ comparison.old.passed }} → {{ stats.passed }}　版本不符 {{ comparison.old.wrong }} →
      {{ stats.wrong }}　 修复 {{ comparison.fixed.length }} 题　新增失败
      {{ comparison.newFailures.length }} 题
      <button class="text-action" @click="report(undefined, comparison.before)">并排比较</button>
      <button
        class="text-action"
        v-for="r in [...comparison.newFailures, ...comparison.fixed]"
        :key="r.id"
        @click="showResult(r.id)"
      >
        {{ r.id }}
      </button>
    </div>
    <template v-if="tab === tabs[1]">
      <div class="line">
        <button class="action" @click="oldCases()">复盘历史 8 题</button>
        <b>已保存的公开案例实测</b
        ><span class="caption">{{ archived.date }} · {{ archived.model }} · 与当前库记录分开</span>
      </div>
      <div class="scroll">
        <table class="matrix">
          <thead>
            <tr>
              <th>评测链路</th>
              <th>通过</th>
              <th>观点覆盖</th>
              <th>引用正确</th>
              <th>差异完整</th>
              <th>Token</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>独立版 · 固定证据</td>
              <td>{{ archived.fixed.pass }}/70</td>
              <td>{{ archived.fixed.covered }}/137</td>
              <td>{{ archived.fixed.correct }}/{{ archived.fixed.cited }}</td>
              <td>{{ archived.fixed.change }}/20</td>
              <td>{{ archived.fixed.tokens }}</td>
            </tr>
            <tr>
              <td>融合版 · 真实 PDF</td>
              <td>{{ archived.fusion.passed }}/70</td>
              <td>{{ archived.fusion.covered }}/137</td>
              <td>{{ archived.fusion.correct }}/{{ archived.fusion.cited }}</td>
              <td>{{ archived.fusion.change }}/20</td>
              <td>{{ archived.fusion.tokens }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="warn">
        A01 有一条原文支持的 aRR 未列入冻结标注，严格口径保留为未通过。融合版
        {{ archived.fusion.called }} 次模型调用，{{
          archived.fusion.n - archived.fusion.called
        }}
        题在本地判断证据不足或需要澄清，{{ archived.fusion.supplemented }} 题补齐漏选证据。
      </div>
      <p class="caption">
        6 份原件自动关联 {{ archived.localLinkage.auto.tp }}/7 对，人工确认
        {{ archived.localLinkage.decisions }} 次后关联 {{ archived.localLinkage.reviewed.tp }}/7
        对。版本不符 {{ archived.fusion.wrong }}/70，原文落点 {{ archived.fusion.landed }}/{{
          archived.fusion.links
        }}。模型调用耗时中位数 {{ archived.latency.fusionCalls.medianMs }} ms，P95
        {{ archived.latency.fusionCalls.p95Ms }} ms。
      </p>
      <p class="caption">
        独立留出研究 RECOVERY 首测 1/4，补齐表格解析后同题回归 4/4。后测不计入独立成绩。
      </p>
    </template>
    <FaultPairs v-else-if="tab === tabs[2]" />
    <template v-if="tab === tabs[0] || tab === tabs[1]">
      <div class="line">
        <label class="lookup"
          ><Search :size="15" /><input
            type="search"
            aria-label="搜索题号或问题"
            v-model="search"
            placeholder="搜索题号或问题"
        /></label>
        <select v-model="filter" aria-label="筛选结果">
          <option v-for="f in ['全部', '未通过', '版本不符', '模型漏选', '历史 8 题']" :key="f">
            {{ f }}
          </option>
        </select>
        <span class="caption">{{ visible.length }} 道题</span>
        <button
          v-if="run && tab === tabs[0] && stats.n > stats.passed"
          class="text-action"
          @click="firstFailed"
        >
          查看未通过题
        </button>
        <button
          v-if="run && tab === tabs[0] && stats.n > stats.passed"
          class="action push"
          :disabled="!!active"
          @click="start(filtered.filter((r) => !r.pass).map((r) => r.id))"
        >
          <RefreshCw />重跑未通过题
        </button>
      </div>
      <div class="panes" :class="{ chosen: selection }">
        <div class="questions">
          <button
            v-for="c in visible"
            :key="c.id"
            :class="{ selected: c.id === detail }"
            @click="detail = c.id"
          >
            <code>{{ c.id }}</code><span>{{ c.question }}</span
            ><strong v-if="results.has(c.id)" :class="results.get(c.id)?.pass ? 'good' : 'bad'">{{
              results.get(c.id)?.pass ? '通过' : '未通过'
            }}</strong
            ><ChevronRight :size="14" />
          </button>
          <p class="caption" v-if="!visible.length">本次筛选暂无题目。</p>
        </div>
        <aside v-if="selection" :key="selection.id">
          <div class="line">
            <b>{{ selection.id }} · {{ selection.original ? '原始题集' : '扩展题集' }}</b
            ><button class="text-action push" @click="detail = ''">关闭详情</button>
          </div>
          <p>{{ selection.question }}</p>
          <small v-if="selection.previous">上轮问题 · {{ selection.previous }}</small>
          <p v-if="selection.remove.length" class="warn">
            本题模拟屏蔽 {{ selection.remove.join('、') }}
          </p>
          <div v-if="postmortem" class="delta">
            <b>历史错题 · 独立版 DeepSeek 归档</b>
            <p>改前回放未通过 · {{ postmortem.cause }}</p>
            <p>改后实测{{ postmortem.outcome }} · {{ postmortem.fix }}</p>
          </div>
          <details :open="!postmortem">
            <summary>必需观点 · {{ selection.required.length }}</summary>
            <div v-for="k in selection.required" :key="k" class="fact">{{ expected(k) }}</div>
          </details>
          <template v-if="tab === tabs[0]">
            <button
              class="action"
              :disabled="!!active || !inventory.size"
              @click="start([selection.id])"
            >
              单题评测 · {{ remote ? 'DeepSeek' : '本地' }}
            </button>
            <template v-if="selected">
              <p v-if="adjudicated.includes(selected.id)" class="delta">
                补标复核通过 · 预印本第 21 页，四药组 aRR 0.62（95% CI 0.33 至
                1.18）。点击「诊断与跟踪」核验原件。
              </p>
              <p v-if="!selected.pass" class="warn">
                {{ selected.issues.join(' · ') }} {{ selected.message }}
              </p>
              <p v-if="selected.missing.length">未覆盖 · {{ selected.missing.join('、') }}</p>
              <p v-if="selected.rawMissing.length">
                系统补齐 · {{ selected.rawMissing.join('、') }}
              </p>
              <button
                v-if="run && run.rows.length === run.ids.length"
                class="action"
                :disabled="!!active || saving"
                @click="report(undefined, undefined, selection.id)"
              >
                完整逐题详情
              </button>
              <button class="action primary" @click="inspectRow" :disabled="!!active">
                诊断与跟踪
              </button>
              <PaperAnswer v-if="selected.answer && !preset" :answer="selected.answer" />
              <p v-else-if="selected.answer">{{ selected.answer.summary }}</p>
              <ExecutionTrace v-if="selected.failureTrace" :run="selected.failureTrace" />
              <ExecutionTrace
                v-else-if="preset && selected.answer?.execution"
                :run="selected.answer.execution"
              />
            </template>
          </template>
          <template v-else-if="history">
            <p>
              固定证据 {{ history.fixed ? '通过' : '未通过' }} · 真实入库
              {{ history.pass ? '通过' : '未通过' }}
            </p>
            <p v-if="!history.pass" class="warn">{{ history.issues.join(' · ') }}</p>
            <div v-for="line in history.evidence" :key="line" class="fact">{{ line }}</div>
            <p>
              历史归档仅保存选证与评分摘要，未采集完整回答和执行节点。当前重跑结果不填入历史记录。
            </p>
            <p>原始选择 · {{ history.order?.join('、') || '未调用模型' }}</p>
            <p v-if="history.restored.length">系统补齐 · {{ history.restored.join('、') }}</p>
          </template>
        </aside>
      </div>
    </template>
  </section>
</template>
<style scoped>
.center.embedded {
  flex: 1;
  background: white;
  min-height: 0;
}
.delta {
  background: #f2f6ff;
  color: #38539f;
  border-radius: 9px;
  font-size: 13px;
  padding: 10px 12px;
}
nav {
  overflow-x: auto;
  white-space: nowrap;
}
.center nav button {
  flex-shrink: 0;
}
@container assistant (max-width:620px) {
  .center.embedded {
    padding: 12px;
    gap: 10px;
  }
  .center h1 {
    font-size: 17px;
  }
  .center nav {
    font-size: 12px;
    gap: 9px;
    flex-wrap: wrap;
  }
  .center .metrics button {
    padding: 7px;
  }
  .center nav button {
    font-size: 12px;
    padding-inline: 0;
  }
  .center .metrics b {
    font-size: 15px;
  }
}

.center {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  overflow: auto;
  container-type: inline-size;
}
.center > * {
  flex-shrink: 0;
}
.center .line {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}
.push {
  margin-left: auto;
}
.center h1 {
  margin: 0 0 3px;
}
.center p {
  margin: 0;
  line-height: 1.6;
}
nav {
  display: flex;
  gap: 20px;
  border-bottom: 1px solid var(--line);
}
nav button {
  padding: 9px 2px;
  color: var(--secondary);
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  color: var(--kb-accent);
  font-weight: 600;
  border-color: currentColor;
}
select,
.lookup {
  font-size: 13px;
  padding: 7px 10px;
  border-radius: 8px;
  background: white;
  border: 1px solid var(--line);
  min-width: 0;
  max-width: 100%;
}
.lookup {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--secondary);
}
.lookup input {
  border: none;
  outline: none;
  background: transparent;
}
.warn {
  border-radius: 9px;
  padding: 9px 12px;
  background: #fff7e6;
  color: #835017;
  font-size: 13px;
  line-height: 1.6;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
}
.metrics button {
  display: grid;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--soft);
}
.metrics span,
small {
  font-size: 12px;
  color: var(--secondary);
}
.metrics b {
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}
progress {
  width: 100%;
  height: 6px;
  accent-color: var(--kb-accent);
}
.panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-height: 310px;
  flex: 1;
}
.chosen {
  grid-template-columns: minmax(0, 4fr) minmax(0, 5fr);
}
.questions,
aside,
.scroll {
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 12px;
  min-width: 0;
}
.questions button {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 14px;
  text-align: left;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
}
.questions button:hover,
.questions .selected {
  background: var(--tint);
}
.questions span {
  flex: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.questions code {
  color: var(--secondary);
}
.good {
  color: #16815f;
}
.bad {
  color: #b4551f;
}
aside {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-wrap: anywhere;
  font-size: 14px;
}
aside > * {
  flex-shrink: 0;
}
aside .action {
  align-self: flex-start;
}
summary {
  cursor: pointer;
  font-weight: 600;
}
.fact {
  padding-top: 4px;
  font-size: 12px;
  color: var(--secondary);
}
@container (max-width:830px) {
  .metrics {
    grid-template-columns: repeat(3, 1fr);
  }
  .chosen {
    grid-template-columns: 1fr;
    grid-template-rows: 190px 360px;
    min-height: 570px;
  }
}
</style>
