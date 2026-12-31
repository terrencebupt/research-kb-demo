<script setup lang="ts">
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { ref, shallowRef, computed, onMounted, onBeforeUnmount } from 'vue'
import {
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  RotateCcw,
  FlaskConical,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-vue-next'
import {
  diagnose,
  suggest,
  alternative,
  faults,
  causes,
  createTicket,
  advance,
  stage,
  type Cause,
  type Fault,
  type Sample,
  type Ticket,
} from '../../domain/paperAudit'
import { caseRecords, publicTrial, replayTicket } from '../../application/paperTracking'
import { beginBatch, nextTrial, readBatches } from '../../application/paperBench'
import { useSession } from '../../application/session'
import { askPaper } from '../../application/service'
import { askPreset } from '../../application/researchPreset'
import { textOf, type Shelf } from '../../domain/paperQA'
import { supplement } from '../../domain/supplement'
import OriginalEvidence from './OriginalEvidence.vue'
import { expected, bench } from '../../domain/paperBench'
const props = defineProps<{ shelf: Shelf; library?: string; initial?: Sample }>()
const emit = defineEmits<{ updated: []; chat: [] }>()
const session = useSession()
const ctx = session.data!.context,
  access = session.data!.knowledge.accessRevision
const items = shallowRef<Ticket[]>([]),
  selected = shallowRef<Ticket>(),
  sample = shallowRef<Sample | undefined>(props.initial)
const fault = ref<Fault>('原始回答'),
  filter = ref('全部'),
  note = ref(''),
  cause = ref<Cause>('其他'),
  status = ref(''),
  busy = ref(false),
  evidence = ref('')
const form = ref<HTMLElement>(),
  panel = ref<HTMLElement>()
function goToRecord() {
  form.value?.scrollIntoView({ block: 'nearest' })
}
const ctrl = new AbortController()
onBeforeUnmount(() => ctrl.abort())
const answer = computed(() => sample.value?.answer)
const current = computed(
  () =>
    selected.value?.before ??
    (sample.value ? diagnose(props.shelf, sample.value, fault.value) : undefined),
)
const extra = computed(() =>
  sample.value?.row ? supplement(props.shelf, sample.value.row) : undefined,
)
const trial = computed(() => bench.find((c) => c.id === sample.value?.row?.id))
const focused = computed(() => answer.value?.facts.find((f) => f.id === evidence.value))
const paper = computed(() => props.shelf.editions.find((e) => e.id === focused.value?.source.item))
const state = computed(() => (selected.value ? stage(selected.value) : ''))
const shown = computed(() =>
  items.value.filter((t) => filter.value === '全部' || stage(t) === filter.value),
)
const available = computed(() =>
  faults.filter((k) => {
    const a = answer.value
    if (!a || sample.value?.row || !a.facts.length) return k === '原始回答'
    if (k === '跨版错引') return !!alternative(props.shelf, a)
    if (k === '遗漏撤回声明')
      return a.facts.some((f) => f.metric === '撤回') && a.facts.some((f) => f.endpoint)
    return true
  }),
)
function resetForm() {
  evidence.value = note.value = status.value = ''
  if (current.value) cause.value = suggest(current.value, sample.value?.row)[0]
}
function view(x?: Sample, t?: Ticket) {
  panel.value?.scrollTo(0, 0)
  selected.value = t
  sample.value = x
  fault.value = t?.fault || '原始回答'
  resetForm()
}
function pick(f: Fault) {
  fault.value = f
  resetForm()
}
const time = (v: number) => new Date(v).toLocaleString('zh-CN', { hour12: false })
async function task(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  status.value = ''
  try {
    await fn()
  } catch (e) {
    if (!ctrl.signal.aborted) status.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function load(t: Ticket, retest = false): Promise<Sample> {
  const { input, trial: id } = t
  if (!id) {
    if (!retest)
      return { ...input, answer: await replayTicket(ctx, t, props.library), remote: t.remote }
    const a = props.library
      ? await askPaper(ctx, { ...input, library: props.library, remote: false }, ctrl.signal)
      : askPreset(props.shelf, input)
    return { ...input, answer: a }
  }
  let row
  if (!props.library) row = retest ? publicTrial(props.shelf, id) : t.publicRow
  else if (retest) {
    const b = await beginBatch(ctx, props.library, [id], t.remote)
    row = await nextTrial(ctx, props.library, b.id, 0, ctrl.signal)
    emit('updated')
  } else {
    const b = (await readBatches(ctx, props.library)).find((b) => b.id === t.batch)
    row = b?.rows.find((r) => r.id === id)
  }
  if (!row) throw Error('原评测记录不可用，请重新评测')
  return { ...input, row, answer: row.answer, batch: t.batch, remote: t.remote }
}
async function open(t: Ticket) {
  view()
  const original = await load(t)
  view(original, t)
}
async function save(t: Ticket) {
  ctrl.signal.throwIfAborted()
  const updated = await caseRecords(ctx, props.shelf, props.library, access, t)
  items.value = updated
  filter.value = '全部'
  selected.value = t
  note.value = ''
  evidence.value = ''
}
function register() {
  if (!sample.value || !current.value) return
  const t = createTicket(sample.value, fault.value, cause.value, note.value, current.value)
  return save(t)
}
async function change(action: Parameters<typeof advance>[1]) {
  const t = selected.value
  if (!t) return
  const result =
    action === '复测' ? diagnose(props.shelf, await load(t, true), '原始回答') : undefined
  await save(advance(t, action, note.value, result))
}
onMounted(() =>
  task(async () => {
    if (props.initial) view(props.initial)
    items.value = await caseRecords(ctx, props.shelf, props.library, access)
    if (!props.initial && items.value.length) await open(items.value[0])
  }),
)
</script>
<template>
  <div class="desk">
    <aside>
      <div class="line">
        <b>问题跟踪 · {{ items.length }}</b>
        <select aria-label="处理状态" v-model="filter">
          <option v-for="k in ['全部', '待处理', '待复测', '复测未通过', '已关闭']" :key="k">
            {{ k }}
          </option>
        </select>
      </div>
      <button
        v-if="props.initial"
        class="entry"
        :class="{ chosen: !selected }"
        :disabled="busy"
        @click="view(props.initial)"
      >
        <small>本次送评</small>{{ props.initial.question }}
      </button>
      <button
        v-for="t in shown"
        :key="t.id"
        class="entry"
        :class="{ chosen: t.id === selected?.id }"
        :disabled="busy"
        @click="task(() => open(t))"
      >
        <div class="line">
          <small>{{ t.fault !== '原始回答' ? '模拟 · ' : '' }}{{ t.trial || t.cause }}</small
          ><span :class="stage(t) === '已关闭' ? 'good' : 'bad'">{{ stage(t) }}</span>
        </div>
        {{ t.input.question }}
      </button>
      <p v-if="!shown.length && !(!items.length && props.initial)" class="empty">
        暂无{{ filter === '全部' ? '' : filter }}记录
      </p>
      <p class="storage">
        {{
          library ? '按当前身份、权限和库版本隔离。' : '示范库记录仅在本标签页保留。'
        }}登记后保存问题与处理记录。
      </p>
    </aside>
    <section v-if="sample && current" class="audit" ref="panel">
      <div class="line">
        <small
          >{{ sample.row ? sample.row.id + ' · 冻结题集' : '对话送评 · 引用核验' }} ·
          {{
            sample.remote
              ? 'DeepSeek 批次'
              : sample.answer?.selected.length
                ? '模型辅助回答 · 按本地证据复测'
                : sample.answer?.model === '本地降级'
                  ? '本地降级'
                  : '本地核验'
          }}</small
        >
        <button class="action" @click="goToRecord">
          {{ selected ? '处理记录 · ' + state : '登记问题' }} <ArrowRight :size="14" />
        </button>
      </div>
      <h2>{{ sample.question }}</h2>
      <p v-if="answer" style="white-space: pre-wrap">{{ textOf(answer) }}</p>
      <p v-else>{{ sample.row?.message || '本次未生成回答' }}</p>
      <ExecutionTrace v-if="answer?.execution" :run="answer.execution" />
      <ExecutionTrace v-else-if="sample.row?.failureTrace" :run="sample.row.failureTrace" />
      <div v-if="available.length > 1 && !selected" class="modes">
        <span><FlaskConical :size="15" /> 模拟错误</span>
        <button
          v-for="k in available"
          :key="k"
          :aria-pressed="k === fault"
          :disabled="busy"
          @click="pick(k)"
        >
          {{ k }}
        </button>
      </div>
      <p v-if="fault !== '原始回答'" class="muted">
        模拟副本 · {{ fault }}。不改原回答，不计入回归。复测将移除模拟错误，按原问题重新生成。
      </p>
      <div v-if="selected?.events.at(-1)?.result" class="quote">
        <b>{{ state }} · 最近复测</b>　{{ selected.events.at(-1)?.note }}
        <p v-for="c in selected.events.at(-1)?.result?.checks" :key="c.id">
          {{ c.id }} · {{ c.error || '匹配' }} · {{ c.actual }}
        </p>
        <small>下方保留登记时的诊断结果</small>
      </div>
      <div class="verdict" :class="{ risk: !current.ok }">
        <div class="line">
          <b
            ><component :is="current.ok ? CheckCircle2 : AlertTriangle" :size="16" />
            {{
              current.ok ? (sample.row ? '整题通过' : '引用核验一致') : current.issues.join(' · ')
            }}</b
          >
          <span v-if="current.total">原文匹配 {{ current.valid }}/{{ current.total }}</span>
        </div>
        <p v-if="!current.ok">{{ suggest(current, sample.row)[1] }}</p>
        <p v-if="!sample.row">
          检查稿别、指标、原文行、页码与撤回依据。自由问题没有标准答案，不能据此判断回答完整性。
        </p>
      </div>
      <p v-if="extra" class="quote">
        补标复核 {{ extra.revision }} · {{ extra.claim }} 是四药组可选 aRR，补标引用
        {{ extra.correct }}/{{ extra.cited }}。原评分和处理记录不变。
      </p>
      <div v-if="sample.row" class="criteria">
        <b
          >必需观点 {{ sample.row.covered }}/{{ sample.row.required }}　严格引用
          {{ sample.row.correct }}/{{ sample.row.cited }}</b
        >
        <p v-for="k in trial?.required" :key="k" :class="{ bad: sample.row.missing.includes(k) }">
          {{ sample.row.missing.includes(k) ? '缺失' : '已覆盖' }} · {{ expected(k) }}
        </p>
      </div>
      <p v-if="sample.row?.rawMissing.length" class="muted">
        模型漏选后由系统补齐 · {{ sample.row.rawMissing.join('、') }}
      </p>
      <div v-for="check in current.checks" :key="check.id" class="check">
        <div class="line">
          <b
            >{{ check.id }} ·
            {{ answer?.facts.find((f) => f.id === check.id)?.label.split(' · ')[0] }}观点</b
          >
          <button class="text-action" @click="evidence = evidence === check.id ? '' : check.id">
            <BookOpen :size="14" /> {{ evidence === check.id ? '收起原文' : '核验原始出处' }}
          </button>
        </div>
        <p>{{ answer?.facts.find((f) => f.id === check.id)?.text }}</p>
        <p :class="check.error ? 'bad' : 'good'">
          {{ check.error || '匹配' }} · {{ fault === '原始回答' ? '实际' : '模拟' }}引用
          {{ check.actual
          }}<span v-if="check.error && fault !== '原始回答'"
            >　原始出处 · 第
            {{ answer?.facts.find((f) => f.id === check.id)?.source.page }} 页</span
          >
        </p>
        <template v-if="focused && paper && evidence === check.id">
          <div class="quote">
            原回答 · {{ paper.name }} · 第 {{ focused.source.page }} 页<br />{{
              focused.source.quote
            }}
          </div>
          <OriginalEvidence
            :key="check.id"
            :claim="focused"
            :edition="paper"
            :revision="shelf.revision"
            :library="library"
          />
        </template>
      </div>
      <div v-if="!selected" class="box" ref="form">
        <div class="line">
          <b>登记 Bad Case</b
          ><select aria-label="问题归因" v-model="cause">
            <option v-for="c in causes" :key="c">{{ c }}</option>
          </select>
        </div>
        <textarea
          aria-label="问题描述"
          v-model="note"
          maxlength="500"
          placeholder="记录实际问题、预期结果或需要人工复核的内容"
        />
        <div class="line">
          <button
            class="text-action"
            @click="note = suggest(current!, sample?.row)[1]"
            v-if="!current.ok"
          >
            填入排查建议
          </button>
          <button
            class="action primary"
            :disabled="busy || !note.trim()"
            @click="
              task(async () => {
                await register()
              })
            "
          >
            <ClipboardCheck />加入问题跟踪
          </button>
        </div>
      </div>
      <div v-else class="box" ref="form">
        <div class="line">
          <b>{{ selected.cause }} · {{ state }}</b
          ><small>处理记录</small>
        </div>
        <p>{{ selected.note }}</p>
        <div class="event" v-for="(event, i) in selected.events" :key="i">
          <small>{{ time(event.time) }} · {{ event.stage }}</small>
          <p>{{ event.note }}</p>
          <p v-if="event.result" :class="event.result.ok ? 'good' : 'bad'">
            原文匹配 {{ selected.before.valid }}/{{ selected.before.total }} →
            {{ event.result.valid }}/{{ event.result.total }}　跨版错引
            {{ selected.before.wrong ? '有' : '无' }} → {{ event.result.wrong ? '有' : '无'
            }}<br />{{ event.result.issues.join(' · ') }}
          </p>
        </div>
        <template v-if="state === '待处理' || state === '复测未通过'">
          <textarea
            aria-label="处理说明"
            v-model="note"
            maxlength="500"
            placeholder="填写已采取的措施或复核依据"
          />
          <div class="line">
            <button
              v-if="
                state === '复测未通过' &&
                !selected.trial &&
                (selected.events.at(-1)?.result?.ok || selected.events.at(-1)?.result?.total === 0)
              "
              class="action"
              :disabled="busy || !note.trim()"
              @click="task(() => change('人工确认'))"
            >
              人工确认关闭
            </button>
            <button
              class="action primary"
              :disabled="busy || !note.trim()"
              @click="task(() => change('处理'))"
            >
              提交处理说明
            </button>
          </div>
        </template>
        <template v-if="state === '待复测'">
          <p v-if="selected.remote" class="bad">
            将向 DeepSeek 发送原问题、候选观点和必要原文摘录，按实际调用计费。
          </p>
          <button class="action primary" :disabled="busy" @click="task(() => change('复测'))">
            <RotateCcw />{{ selected.remote ? '调用 DeepSeek 复测' : '按原条件复测' }}
          </button>
        </template>
        <button
          v-if="state === '已关闭'"
          class="action"
          :disabled="busy"
          @click="task(() => change('重开'))"
        >
          重新打开
        </button>
      </div>
    </section>
    <div class="empty" v-else-if="!busy">
      <ClipboardCheck :size="28" />
      <h2>从一次回答开始核验</h2>
      <p>在回答下点击「评测回答」，也可以从回归题目详情进入。</p>
      <button class="action" @click="emit('chat')">前往科研问答</button>
    </div>
    <p role="alert" v-if="status">{{ status }}</p>
  </div>
</template>
<style scoped>
.desk {
  display: grid;
  grid-template-columns: minmax(230px, 29%) minmax(0, 1fr);
  gap: 18px;
  min-height: 370px;
  flex: 1;
  font-size: 13px;
  line-height: 1.65;
  container-type: inline-size;
}
aside,
.audit,
.box {
  border-radius: 12px;
  border: 1px solid var(--line);
  padding: 16px;
  min-width: 0;
  overflow: auto;
  overflow-wrap: anywhere;
}
.line,
.modes,
.modes span,
.verdict b,
.text-action {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.line {
  justify-content: space-between;
}
.entry {
  display: grid;
  gap: 4px;
  text-align: left;
  padding: 11px;
  margin-top: 9px;
  width: 100%;
  border-radius: 8px;
  background: var(--soft);
  border: 1px solid transparent;
}
.entry:hover,
.chosen {
  border-color: #becdfa;
  background: #f4f7ff;
}
small,
.muted,
.storage,
.empty {
  color: var(--secondary);
  font-size: 12px;
}
.storage,
.empty {
  padding: 20px 3px;
}
.empty {
  text-align: center;
}
.audit h2,
.empty h2 {
  font-size: 16px;
  color: var(--ink);
  margin: 9px 0;
}
.audit > p {
  margin: 5px 0;
}
.modes {
  margin-top: 16px;
}
.modes button,
.modes span {
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 7px;
  background: var(--soft);
}
.modes span {
  background: transparent;
  padding-left: 0;
}
.modes button[aria-pressed='true'] {
  background: var(--tint);
  color: var(--kb-accent);
  font-weight: 600;
}
.verdict,
.quote,
.criteria {
  padding: 11px 14px;
  border-radius: 9px;
  margin-top: 13px;
  background: #f0faf6;
  color: #186d54;
}
.verdict.risk {
  background: #fffaef;
  color: #905311;
}
.quote,
.criteria,
.box {
  background: var(--soft);
  color: var(--secondary);
}
.good {
  color: #186d54;
}
.bad,
[role='alert'] {
  color: #ae5418;
}
.check {
  border-bottom: 1px solid var(--line);
  padding: 12px 0;
}
.check p {
  margin: 3px 0;
}
.box {
  margin-top: 16px;
  color: var(--ink);
}
.event {
  border-left: 2px solid #b9ccfb;
  margin: 10px 0;
  padding: 0 12px;
}
textarea,
select {
  border: 1px solid var(--line);
  background: white;
  padding: 7px;
  border-radius: 7px;
  max-width: 100%;
  min-width: 0;
  font-size: 13px;
}
textarea {
  width: 100%;
  display: block;
  margin: 10px 0;
  min-height: 65px;
  resize: vertical;
}
[role='alert'] {
  grid-column: 1/-1;
}
@container (max-width:760px) {
  .desk {
    grid-template-columns: 1fr;
    grid-template-rows: auto 520px;
    min-height: 640px;
  }
  aside {
    max-height: 165px;
  }
  .audit,
  aside {
    padding: 11px;
  }
}
</style>
