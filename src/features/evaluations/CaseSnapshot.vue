<script setup lang="ts">
import { safeText } from '../../domain/retrievalTrace'
import { roles } from '../../domain/model'
import { computed, watch, ref, shallowRef, onBeforeUnmount, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { useSession } from '../../application/session'
import { readRetrieval, type TraceRead } from '../../application/readRetrieval'
import { issuesPath, reportFilters } from '../../app/evaluationRoutes'
import { diagnose, nodeName } from '../../domain/diagnosis'
import { defaultStep, diagnosisLabel, type TraceView } from '../../domain/traceProjection'
import type { Snapshot } from '../../domain/retrievalTrace'
import EvidenceReview from './EvidenceReview.vue'
import type { Item } from '../../domain/evaluationReport'
import { refKey } from '../../domain/evaluations'
import { standardDescription, factLabel } from '../../domain/paperBench'
import { statistic } from '../../domain/paperReview'
import { points } from '../../domain/evaluationReport'
import { describePosition } from '../../domain/paperVerification'
import { originals } from '../../domain/paperSources'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
const props = defineProps<{
  item: Item
  anchor?: string
  startStep?: number
  sample?: { snapshot: Snapshot; id: string }
  blind?: boolean
  displayId?: string
  related?: string
}>()
const task = computed(() => props.item.report.task)
const c = computed(() => props.item.question)
const trial = computed(() => c.value.trial)
const a = computed(() => props.item.attempt)
const out = computed(() => a.value?.output)
const paper = computed(() => out.value?.paper)
const trace = computed(() => out.value?.trace ?? a.value?.failure)
const supplement = computed(() =>
  out.value?.sources.length === paper.value?.links ? paper.value?.review : undefined,
)
const claims = computed(() =>
  paper.value?.answer?.facts.map((f, i) => ({
    f,
    src: out.value?.sources[i],
    proof: paper.value?.proofs?.[i],
    check: paper.value?.verification?.checks[i],
  })),
)
const selection = computed(() => {
  const e = trace.value
  if (!e) return ['未采集', '未采集', '未采集']
  const local = !e.request || e.request.upstream === '未调用'
  return [
    e.request?.purpose === '受约束生成'
      ? '使用冻结证据，无需模型选证'
      : e.selected?.join('、') || (local ? '未调用' : '未采集'),
    e.request?.purpose === '受约束生成'
      ? '无需补齐'
      : e.restored?.join('、') || (e.restored ? '无需补齐' : local ? '无需补齐' : '未采集'),
    task.value.inject === c.value.id
      ? task.value.exercise
        ? 'E1 已换为初稿，其他引用保留'
        : '副本引用已移除'
      : e.final?.join('、') || (e.final ? '无引用' : '未采集'),
  ]
})
const summary = computed(() =>
  ['观点覆盖', '引用正确', '原文落点'].map((name, i) => {
    const list = points(props.item, (['观点覆盖', '引用正确', '原文落点'] as const)[i])
    return (
      name + ' ' + (list.length ? list.filter((x) => x.hit).length + '/' + list.length : '不适用')
    )
  }),
)
function publicLink(path: string) {
  return Object.values(originals).some((url) => path.startsWith(url + '#page='))
}

const session = useSession(),
  route = useRoute()
const tab = ref(props.sample || props.blind ? '执行轨迹 Trace' : '题目与回答')
const step = ref(1),
  claim = ref(''),
  guess = ref(''),
  submitted = ref(''),
  record = shallowRef<TraceRead>()
const hidden = computed(() => props.blind && !submitted.value)
const execution = computed(() => out.value?.checksTrace ?? trace.value)
const snapshot = computed(
  () =>
    props.sample?.snapshot ??
    (record.value && 'detail' in record.value ? record.value.detail : undefined),
)
const assessment = computed(() =>
  record.value && 'assessment' in record.value ? record.value.assessment : undefined,
)
const diagnosis = computed(() =>
  props.sample ? diagnose(props.sample.snapshot) : assessment.value?.diagnosis,
)
const findings = computed(() => diagnosis.value?.findings ?? [])
const reason = computed(() =>
  record.value && !('detail' in record.value) ? record.value.state : undefined,
)
const blocked = computed(() => reason.value === '无权查看')
const initial = computed(() => (snapshot.value ? defaultStep(diagnosis.value) : 1))
const result = computed(() =>
  props.sample ? snapshot.value?.generation?.grade?.result : itemResult(),
)
function itemResult() {
  return ['失败', '已取消', '待运行', '运行中'].includes(props.item.row.status)
    ? '未计分'
    : props.item.row.status
}
const mode = computed(() =>
  props.sample
    ? '隔离回放'
    : props.blind
      ? '独立判断'
      : props.item.report.legacy
        ? '历史批次'
        : task.value.mode,
)
const context = computed<TraceView>(() => ({
  snapshot: snapshot.value,
  originals: out.value?.sources,
  diagnosis: hidden.value ? undefined : diagnosis.value,
  blind: !!hidden.value,
  replay: !!props.sample,
  reason: reason.value ? reason.value + ' · 只能核对当时留存的步骤。' : undefined,
}))
const choices = computed(() =>
  snapshot.value
    ? ['无异常', '记录不足', '标注争议', ...Array.from({ length: 13 }, (_, i) => nodeName(i + 1))]
    : ['记录不足', '无异常'],
)
const verdict = computed(() => {
  const d = diagnosis.value
  if (!d || d.status === '记录不足') return ['记录不足']
  if (d.status === '正常') return ['无异常']
  return d.findings.flatMap((f) =>
    f.kind === '标注争议' ? ['标注争议'] : f.first ? [nodeName(f.first)] : [],
  )
})
const summaryText = computed(
  () => findings.value.find((x) => x.first === initial.value) ?? findings.value[0],
)
const trail = computed(() => props.item.report.tracking?.find((x) => x.id === c.value.id))
const register = computed(
  () =>
    !props.sample &&
    ['a', 'editor'].includes(session.role) &&
    a.value &&
    task.value.state === '已完成' &&
    ['未通过', '失败'].includes(props.item.row.status),
)
const rawAnswer = computed(() =>
  props.sample ? snapshot.value?.generation?.final : out.value?.text,
)
function openStep(n: number) {
  step.value = n
  tab.value = '执行轨迹 Trace'
}
function selectEvidence(id: string) {
  claim.value = id
  tab.value = '证据核对'
}
function submit() {
  if (guess.value) {
    submitted.value = guess.value
    openStep(initial.value)
  }
}
const container = ref<HTMLElement>()
const leadDetail = computed(() => {
  const b = snapshot.value?.generation?.bindings?.find((x) => x.error)
  const spot = (s: string) =>
    [s.split(' · ')[0], s.match(/第 *[0-9]+ *页/)?.[0]].filter(Boolean).join(' ')
  if (initial.value === 12 && b && b.declared && b.actual && spot(b.declared) !== spot(b.actual))
    return b.claim + ' 声明 ' + spot(b.declared) + '，实际落点为 ' + spot(b.actual) + '。'
  return summaryText.value?.difference
})
let serial = 0
watch(
  () => [
    session.data?.active,
    session.data?.traceAccess,
    session.data?.context,
    execution.value?.id,
  ],
  async () => {
    const seq = ++serial
    record.value = undefined
    if (!session.data?.active || !execution.value) return
    const run = execution.value
    const read = await readRetrieval(session.data.context, run.id, run.retrievalVersion)
    if (seq !== serial) return
    record.value = read
    if (!hidden.value) {
      if (props.startStep) tab.value = '执行轨迹 Trace'
      step.value = props.startStep || initial.value
      if (!props.anchor && diagnosisLabel(diagnosis.value) === '已定位')
        tab.value = '执行轨迹 Trace'
      if (supplement.value && !props.sample) claim.value = supplement.value.claim
    }
    if (props.anchor && !hidden.value) {
      await nextTick()
      if (seq === serial)
        container.value?.querySelector('.focused')?.scrollIntoView({ block: 'center' })
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => serial++)
</script>
<template>
  <article ref="container" class="snapshot" :data-case="blind ? undefined : (sample?.id ?? c.id)">
    <div class="case-head">
      <header>
        <b>{{ displayId || c.id }}　{{ task.target.label }}</b
        ><span
          >{{ mode }} · {{ snapshot?.generation?.grade?.standard || task.policy }} · 第
          {{ item.row.attempts.length || '—' }} 次尝试</span
        >
      </header>
      <div class="identity">
        <span>执行 · {{ sample ? '完成' : execution?.state || item.row.status }}</span
        ><span>判定 · {{ result }}</span>
        <span v-if="!hidden">诊断 · {{ blocked ? '无权查看' : diagnosisLabel(diagnosis) }}</span>
        <details>
          <summary>
            {{ sample ? '源执行' : '执行' }} {{ execution?.id.slice(0, 8) || '未采集' }} · r{{
              task.target.revision
            }}
          </summary>
          <p>
            {{ execution?.id }} · 尝试 {{ a?.id
            }}<template v-if="sample && !hidden"> · {{ sample.id }}</template>
          </p>
        </details>
      </div>
      <nav aria-label="逐题详情标签">
        <button
          v-for="t in ['题目与回答', '执行轨迹 Trace', '证据核对', '问题与复测']"
          :key="t"
          :aria-pressed="tab === t"
          :disabled="hidden && t === '问题与复测'"
          @click="tab = t"
        >
          {{ t }}
        </button>
      </nav>
    </div>
    <p v-if="blocked" role="alert">当前身份无权核对本次执行，请重新检查授权。</p>
    <p v-else-if="execution && !record">正在核对执行权限…</p>
    <template v-else>
      <div v-if="hidden" class="judge">
        <select v-model="guess" aria-label="独立判断">
          <option value="">选择首个偏差或判断</option>
          <option v-for="v in choices" :key="v">{{ v }}</option>
        </select>
        <button class="action" :disabled="!guess" @click="submit">提交并核对</button>
      </div>
      <p v-else-if="submitted" class="note">
        你的判断 · {{ submitted }}　{{
          verdict.includes(submitted) ? '与参考判断一致' : '与参考判断不同'
        }}
        · 参考 {{ verdict.join('、') || '待评审' }}
      </p>
      <div class="lead" v-if="!hidden && findings.length">
        <button v-for="(f, i) in findings" :key="i" @click="openStep(f.first ?? f.range?.[0] ?? 1)">
          <b
            >{{ f.first ? nodeName(f.first) : f.range?.map(nodeName).join(' 至 ') }} ·
            {{ f.kind }}</b
          >　{{ f.fact }}　查看依据 ↗
        </button>
        <p>{{ leadDetail }}</p>
      </div>
      <p v-else-if="!hidden && diagnosis?.status === '正常'" class="note">
        已核对本次记录，未发现可证实的偏差。
      </p>
      <p class="note" v-else-if="reason">{{ reason }} · 此记录仅展示已保存的内容。</p>
      <section v-if="tab === '执行轨迹 Trace'">
        <ExecutionTrace
          v-if="execution"
          :run="execution"
          :explorer="context"
          :step="step"
          @select="openStep"
          @evidence="selectEvidence"
        />
        <p v-else>本次没有可核查的执行记录。</p>
      </section>
      <EvidenceReview
        v-else-if="tab === '证据核对'"
        :item="item"
        :snapshot="snapshot"
        :claim="claim"
        :blind="!!hidden"
        :replay="!!sample"
        @select="claim = $event"
        @trace="openStep" />
      <section v-else-if="tab === '问题与复测' && !hidden">
        <h3>处理依据</h3>
        <div v-for="(f, i) in findings" :key="i" class="claim">
          <b>{{ f.fact }} · {{ f.owner || '待补证' }}</b>
          <p>{{ f.upstream }}</p>
          <p>{{ f.next }}</p>
        </div>
        <template v-if="sample">
          <p v-if="result === '通过'">正常对照，无需登记。</p>
          <template v-else>
            <p>演练单只关联本次对照与源执行，原任务评分保持不变。</p>
            <RouterLink
              v-if="!blind && related"
              :to="{
                path: issuesPath,
                query: {
                  ...reportFilters(route.query),
                  library: task.target.library,
                  app: route.query.app,
                  id: related,
                },
              }"
              >查看已有演练单 · {{ related.slice(0, 8) }} ↗</RouterLink
            >
            <RouterLink
              v-else-if="!blind && a && ['a', 'editor'].includes(session.role)"
              :to="{
                path: issuesPath,
                query: {
                  ...reportFilters(route.query),
                  library: task.target.library,
                  app: route.query.app,
                  run: task.id,
                  row: sample.id,
                  ref: a.id,
                },
              }"
            >
              登记演练问题 ↗
            </RouterLink>
            <p v-else>当前仅可查看。</p>
          </template>
        </template>
        <template v-else>
          <p>跟踪状态 · {{ trail?.state || '未登记' }}　原执行 {{ execution?.id }}</p>
          <RouterLink
            v-if="trail?.related || task.issueId"
            :to="{
              path: issuesPath,
              query: { id: trail?.related || task.issueId, library: task.target.library },
            }"
            >打开问题单与复测记录 ↗</RouterLink
          >
          <RouterLink
            v-else-if="register"
            :to="{
              path: issuesPath,
              query: {
                ...reportFilters(route.query),
                library: route.query.library,
                app: route.query.app,
                run: task.id,
                row: c.id,
                ref: a?.id,
              },
            }"
            >登记并跟踪问题 ↗</RouterLink
          >
          <p v-else>{{ result === '通过' ? '当前样本已通过。' : '当前状态或权限仅允许查看。' }}</p>
        </template>
        <template v-if="assessment"
          ><h3>复核记录</h3>
          <p v-for="r in assessment.history.filter((x) => x.sample === sample?.id)" :key="r.at">
            {{ r.by }} · {{ new Date(r.at).toLocaleString() }} · {{ r.decision }} · {{ r.note }}
            {{ r.advice }}
          </p></template
        >
      </section>
      <div v-else-if="sample || blind" class="layout">
        <section>
          <h3>题目与回答</h3>
          <p class="question">{{ safeText(c.question) }}</p>
          <p v-if="trial?.previous">上轮问题 · {{ trial.previous }}</p>
          <p v-if="c.review?.prior">上文 · {{ safeText(c.review.prior || '') }}</p>
          <p class="full-answer">{{ safeText(rawAnswer || '未采集回答') }}</p>
          <p v-for="n in sample ? [] : paper?.answer?.notice" :key="n">{{ n }}</p>
        </section>
        <section>
          <h3>审核标准</h3>
          <p v-if="hidden">提交独立判断后可核对评分标准。</p>
          <p v-else-if="sample">
            核对正式版肺炎发生率的统计结论与出处，区分当前依据和已撤回的历史材料。
          </p>
          <p v-else-if="trial">
            {{ standardDescription(trial).action }} · {{ standardDescription(trial).forbid }}
          </p>
          <p v-else>{{ safeText(c.review?.condition || '按任务已启用的规则评审') }}</p>
          <p v-if="!hidden">
            {{
              sample
                ? snapshot?.generation?.grade?.dependencies?.[0].name
                : trial
                  ? standardDescription(trial).expected
                  : safeText(c.expected || '')
            }}
          </p>
          <button v-if="!hidden" class="action" @click="openStep(initial)">查看相关节点</button>
        </section>
      </div>
      <template v-else>
        <details class="meta">
          <summary>
            执行信息 · {{ task.policy }} · {{ new Date(task.started).toLocaleString() }}
          </summary>
          <p>
            {{ task.name }} · {{ item.report.legacy ? '科研批次' : 'v' + task.version }} ·
            {{ task.generate ? '严格受约束生成' : task.remote ? '严格模型核验' : '无新增模型调用' }}
          </p>
          <p>库编号 {{ task.target.library }}</p>
          <p>
            {{ task.policy }} · {{ task.rules.join('、') }} ·
            {{ new Date(task.started).toLocaleString() }}
          </p>
          <small
            >任务 {{ task.id }}<span v-if="task.source"> · 来源 {{ task.source }}</span></small
          >
          <p v-if="a?.started">
            本次尝试 · {{ new Date(a.started).toLocaleString() }} ·
            {{ a.ended !== undefined ? a.ended - a.started + ' ms' : '耗时见执行记录' }}
          </p>
          <p v-if="!item.report.legacy">
            目标配置 · {{ task.target.model }} · {{ task.target.app || '知识库'
            }}<span v-if="task.target.version"> · a{{ task.target.version }}</span>
          </p>
        </details>
        <div class="layout">
          <section>
            <h3>问题与范围</h3>
            <p class="question">{{ safeText(c.question) }}</p>
            <template v-if="trial">
              <p>
                研究范围 · {{ trial.selected || '未指定' }} ·
                {{ paper?.answer?.basis?.range || '未记录限定范围' }}
              </p>
              <div class="note prior" v-if="trial.previous">
                <p>上轮问题 · {{ trial.previous }}</p>
                <p>
                  上轮回答未采集。{{
                    paper?.priorScope
                      ? '已保存上轮范围 · ' +
                        [paper.priorScope.work, paper.priorScope.endpoint, paper.priorScope.metric]
                          .filter(Boolean)
                          .join(' / ')
                      : '上轮结构化范围未采集。'
                  }}
                </p>
              </div>
              <p class="note mask" v-if="trial.remove.length">
                模拟屏蔽 · {{ trial.remove.join('、') }}
              </p>
            </template>
            <h3>完整回答</h3>
            <p v-if="task.retrievalOnly">仅执行检索，未生成回答。</p>
            <p v-else-if="out" class="full-answer">{{ safeText(out.text) }}</p>
            <p v-else class="note">{{ safeText(a?.error || '本题暂无回答记录') }}</p>
            <p v-for="n in paper?.answer?.notice" class="note" :key="n">{{ n }}</p>
          </section>
          <section>
            <h3>审核标准</h3>
            <template v-if="trial">
              <p>
                {{ standardDescription(trial).action }} ·
                {{ standardDescription(trial).versions.join('、') || '不限稿别' }}
              </p>
              <p>必答 · {{ standardDescription(trial).expected }}</p>
              <p>禁答 · {{ standardDescription(trial).forbid }}</p>
              <p v-if="paper?.answer?.decision">
                回答时治理 · {{ paper.answer.decision.status }} ·
                {{ paper.answer.decision.category }}
              </p>
            </template>
            <template v-else>
              <p v-if="c.review">
                上文 · {{ safeText(c.review.prior || '无') }}<br />{{ c.review.action }} ·
                {{ safeText(c.review.condition) }}<br />禁答 ·
                {{ safeText(c.review.forbid || '无') }}
              </p>
              <template v-if="c.review?.gold">
                <p>
                  {{ safeText(c.review.gold.endpoint) }} · {{ c.review.gold.risk }}风险 · 标准 v{{
                    c.review.gold.version
                  }}
                </p>
                <p>
                  可接受稿件 · {{ c.review.gold.editions.join('、') || '无' }}<br />可选事实 ·
                  {{ safeText(c.review.gold.optional || '无') }}
                </p>
                <p v-for="e in c.review.gold.equivalents" :key="e.source.path">
                  第 {{ e.primary + 1 }} 组等价证据 · {{ e.source.title }} 第 {{ e.source.page }} 页
                </p>
                <p>
                  标注 {{ roles[c.review.gold.author] }} · 复核 {{ roles[c.review.by] }} ·
                  {{ safeText(c.review.gold.note || '') }}
                </p>
              </template>
              <p>必答关键词 · {{ safeText(c.expected || '未指定') }}</p>
            </template>
            <p v-if="supplement">可选补充 · {{ supplement.claim }}（独立复核）</p>
            <h3>评分依据</h3>
            <p v-if="c.id === 'B01' && trial && paper?.verification" class="scores">
              引用匹配 {{ points(item, '原文落点').filter((p) => p.hit).length }}/{{
                paper.verification.checks.length
              }}
              · {{ task.exercise ? 'E1 跨版错引副本' : task.issueId ? '问题复测' : '本次记录' }}
            </p>
            <p v-if="task.exercise" class="note">
              检索和回答文字沿用原题。E1 错引使正式版结论缺少正确依据，影响观点支持与引用判定。
            </p>
            <p class="checks">
              <span v-for="(pass, label) in a?.checks" :key="label" :class="{ bad: !pass }"
                >{{ label }} · {{ pass ? '通过' : '未通过' }}</span
              >
            </p>
            <p v-if="a?.review">人工评审 · {{ a.review.note }}</p>
            <template v-if="trial">
              <p v-if="paper" class="scores">
                {{ summary.join(' · ') }} ·
                {{
                  paper.wrongVersion
                    ? '版本不符'
                    : !points(item, '版本不符').length
                      ? '版本未判定'
                      : '未检出版本不符'
                }}
              </p>
            </template>
          </section>
          <section>
            <h3>预期与实际证据</h3>
            <template v-if="trial">
              <p v-if="!trial.required.length">本题无必答观点，按应答策略核验。</p>
              <p
                v-for="k in trial.required"
                :key="k"
                class="required"
                :class="{ focused: anchor === 'expected-' + k }"
                :data-anchor="'expected-' + k"
              >
                {{ paper ? (paper.missing.includes(k) ? '缺失' : '覆盖') : '未测' }} ·
                {{ paper?.targets?.find((t) => t.key === k)?.label || factLabel(k) }}
                <template v-if="paper?.targets?.find((t) => t.key === k)?.location">
                  <small>{{ paper.targets.find((t) => t.key === k)?.location }}</small>
                  <RouterLink
                    :to="paper.targets.find((t) => t.key === k)!.reference!"
                    rel="noopener"
                    target="_blank"
                    >核验预期原文 ↗</RouterLink
                  >
                </template>
                <small v-else-if="!paper?.targets?.find((t) => t.key === k)?.reference"
                  >该稿件或标准位置不可用</small
                >
                <a
                  v-for="t in paper?.targets?.filter(
                    (t) => t.key === k && t.reference && publicLink(t.reference),
                  )"
                  :key="t.key"
                  :href="t.reference"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  核验预期原文 ↗</a
                >
              </p>
              <p v-if="paper?.issues.length" class="bad">{{ paper.issues.join('、') }}</p>
              <p v-if="paper && !paper.proofs">历史记录未采集逐条判定，仅展示已有证据。</p>
              <div class="note" v-if="supplement">
                <b>标注遗漏 · {{ supplement.claim }} 为可选观点</b>
                <p>
                  冻结 {{ task.policy }} · 引用 {{ paper?.correct }}/{{ paper?.cited }} · 未通过
                </p>
                <p>
                  补标 {{ supplement.revision }} · 引用 {{ supplement.correct }}/{{
                    supplement.cited
                  }}
                  · 复核通过
                </p>
                <p>
                  预印本第 21 页 aRR 0.62，95% CI 0.33 至 1.18。复核沿用原回答，不改变冻结评分。
                </p>
              </div>
              <h3>观点与引用 · {{ claims?.length ?? '未测' }}</h3>
              <p v-if="claims?.length === 0">无观点输出，未生成引用。</p>
              <section
                v-for="{ f, src, proof, check } in claims"
                :key="f.id"
                class="claim"
                :class="{ focused: anchor === 'claim-' + f.id }"
                :data-anchor="'claim-' + f.id"
              >
                <b>{{ f.id }} · {{ safeText(f.text) }}</b>
                <button
                  v-if="proof?.correct === false || check?.error"
                  class="text-action"
                  @click="
                    openStep(
                      findings.find((x) =>
                        x.ids.some((id) =>
                          snapshot?.generation?.bindings
                            ?.find((y) => y.claim === f.id)
                            ?.ids.includes(id),
                        ),
                      )?.first ?? initial,
                    )
                  "
                >
                  定位相关节点
                </button>
                <p>
                  预期引用 · {{ proof?.label || '未采集逐条标注'
                  }}<template v-if="supplement?.claim === f.id">
                    · {{ supplement.revision }} 补标 A.pre.v1 第 21 页</template
                  >
                </p>
                <a
                  v-if="proof?.reference && publicLink(proof.reference)"
                  class="reference"
                  :href="proof.reference"
                  target="_blank"
                  rel="noopener noreferrer"
                  >核验预期原文 ↗</a
                >
                <RouterLink
                  v-if="proof?.reference?.startsWith('/knowledge/')"
                  :to="proof.reference"
                  target="_blank"
                  rel="noopener"
                  >核验预期原文 ↗</RouterLink
                >
                <template v-if="src">
                  <p>
                    答案标注 · {{ f.label }} · {{ src.title }} · v{{ src.v }} · 第 {{ src.page }} 页
                  </p>
                  <p>
                    {{ statistic(f) }}
                    {{ paper?.bindings?.find((b) => b.id === f.id)?.line || '未采集行位置' }}
                  </p>
                  <template v-if="check">
                    <p>
                      预期稿件 ·
                      {{ check.key ? describePosition(check.expected) : '冻结标准未收录此观点' }}
                    </p>
                    <p>实际落点 · {{ describePosition(check.actual) }}</p>
                    <p class="bad" v-if="check.error">{{ check.error }}</p>
                  </template>
                  <blockquote>{{ safeText(src.quote) }}</blockquote>
                  <details>
                    <summary>实际点击目标</summary>
                    <code>{{ src.path }}</code>
                  </details>
                  <a
                    v-if="publicLink(src.path)"
                    :href="src.path"
                    rel="noopener noreferrer"
                    target="_blank"
                    >核验原文 ↗</a
                  >
                  <RouterLink
                    v-else-if="src.path.startsWith('/knowledge/')"
                    :to="src.path"
                    target="_blank"
                    rel="noopener"
                    >核验原文 ↗</RouterLink
                  >
                  <span v-else>原件不可用</span>
                  <small v-if="proof">
                    ·
                    {{
                      proof.counted
                        ? proof.correct && !check?.error
                          ? '引用正确'
                          : '引用未通过'
                        : '合并计数'
                    }}
                    ·
                    {{
                      check?.error ||
                      paper?.bindings?.find((b) => b.id === f.id)?.error ||
                      (proof.landed ? '落点正确' : '落点错误')
                    }}</small
                  >
                </template>
                <p v-else class="bad">
                  实际引用缺失{{ task.inject === c.id ? ' · 模拟移除' : '' }}
                </p>
              </section>
            </template>
            <template v-else>
              <div v-for="x in c.review?.anchors" :key="x.path + x.index">
                <p>
                  预期 · {{ x.title }} v{{ x.v }} · 第 {{ x.page }} 页 · 行起点 {{ x.anchorStart }}
                </p>
                <blockquote>{{ safeText(x.quote) }}</blockquote>
                <RouterLink :to="x.path" target="_blank" rel="noopener">核验预期原文 ↗</RouterLink>
              </div>
              <p>
                预期关键词 · {{ safeText(c.expected || '无') }}　预期证据 ·
                {{ safeText(c.evidence || '无') }}
              </p>
              <p>
                {{ task.target.kind === '科研' ? '已选证据版本' : '候选' }} ·
                {{ out?.retrieved.join('、') || '无' }}
              </p>
              <div class="claim" v-for="(src, i) in out?.sources" :key="i">
                <p>实际引用 · {{ refKey(src) }} · {{ src.title }} · 第 {{ src.page }} 页</p>
                <blockquote>{{ safeText(src.quote) }}</blockquote>
                <RouterLink
                  v-if="src.path.startsWith('/knowledge/')"
                  :to="src.path"
                  target="_blank"
                  rel="noopener"
                  >核验原文 ↗</RouterLink
                >
              </div>
              <p v-if="!out?.sources.length">无引用</p>
            </template>
          </section>
        </div>
        <h3>执行记录与重试</h3>
        <div class="selection" v-if="task.target.kind === '科研'">
          <div v-for="(label, i) in ['模型原选', '系统补齐', '最终交付']" :key="label">
            <small>{{ label }}</small><b>{{ selection[i] }}</b>
          </div>
        </div>
        <p v-if="a?.scoreError" class="bad">
          评分执行异常，样本待评审。可回评测任务仅重试评分，保留当前交付。
        </p>
        <ExecutionTrace v-if="out?.checksTrace" :run="out.checksTrace" />
        <p v-if="task.source">展示原执行记录，本次{{ task.mode }}未重新请求模型。</p>
        <ExecutionTrace v-if="trace" :run="trace" />
        <p v-else>未采集执行轨迹</p>
        <p v-for="line in paper?.answer?.trace" :key="line">{{ line }}</p>
        <details v-for="(attempt, index) in item.row.attempts.slice(0, -1)" :key="attempt.id">
          <summary>第 {{ index + 1 }} 次 · {{ attempt.error || '已执行' }}</summary>
          <p>{{ attempt.output?.text }}</p>
          <ExecutionTrace v-if="attempt.output?.checksTrace" :run="attempt.output.checksTrace" />
          <ExecutionTrace v-if="attempt.output?.trace" :run="attempt.output.trace" />
          <ExecutionTrace v-else-if="attempt.failure" :run="attempt.failure" />
        </details> </template
    ></template>
  </article>
</template>
<style scoped>
.meta {
  color: var(--secondary);
  font-size: 13px;
}
.meta summary {
  cursor: pointer;
}

.snapshot {
  container-type: inline-size;
}
.layout {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0;
}
.layout > section {
  min-width: 0;
}
@container (min-width:780px) {
  .layout > section:nth-child(3) {
    grid-column: 1/-1;
  }
  .layout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
    gap: 24px;
  }
}
.selection {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 14px;
}
.selection > div {
  background: var(--aside);
  border-radius: 8px;
  padding: 10px;
}
.selection b {
  display: block;
}
.required small,
.required a {
  display: block;
}

.snapshot {
  overflow-wrap: anywhere;
  line-height: 1.7;
  font-size: 14px;
  min-width: 0;
}
header,
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
}
header strong,
a,
.question {
  color: var(--accent);
}
h3 {
  font-size: 14px;
  border-top: 1px solid var(--line);
  margin: 16px 0 8px;
  padding-top: 12px;
}
p {
  margin: 6px 0;
  white-space: pre-wrap;
}
small,
blockquote {
  color: var(--secondary);
}
blockquote {
  margin: 8px 0;
  padding: 3px 12px;
  border-left: 3px solid #ccd9ef;
}
.note,
.claim,
.required {
  padding: 10px 12px;
  margin: 8px 0;
  background: var(--aside);
  border-radius: 8px;
}
.note,
.focused {
  background: #fff6e2;
  color: #714614;
}
.focused {
  outline: 2px solid #e9bc61;
}
.bad {
  color: #ac3030;
}
.full-answer {
  line-height: 1.85;
}
.case-head {
  background: white;
  position: sticky;
  top: var(--bar-height, 70px);
  z-index: 1;
  padding: 8px 0 0;
}
.identity,
nav,
.judge {
  display: flex;
  gap: 8px 16px;
  align-items: center;
  flex-wrap: wrap;
}
.identity {
  font-size: 12px;
  color: var(--secondary);
  margin: 4px 0;
}
nav {
  border-bottom: 1px solid var(--line);
  margin-bottom: 12px;
  overflow: auto;
  flex-wrap: nowrap;
  scrollbar-width: thin;
}
nav button {
  white-space: nowrap;
  padding: 8px 2px;
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}
.lead,
.judge {
  margin: 10px 0;
  padding: 10px 14px;
  border-radius: 8px;
  background: #f0f5ff;
}
.lead button {
  display: block;
  text-align: left;
  color: #154daa;
}
.lead p {
  max-height: 85px;
  overflow: auto;
  margin: 3px 0;
}
.judge select {
  border: 1px solid var(--line);
  padding: 7px;
  border-radius: 6px;
  background: white;
}
@container (max-width:650px) {
  .case-head {
    position: static;
  }
  nav {
    gap: 12px;
    font-size: 13px;
  }
  .identity {
    gap: 4px 10px;
  }
  .selection {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
