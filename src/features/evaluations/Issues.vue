<script setup lang="ts">
import { safeText } from '../../domain/retrievalTrace'
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, RefreshCw } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { issueBoard, registerIssue, actIssue } from '../../application/issues'
import IssueTrials from './IssueTrials.vue'
import IssuePlan from './IssuePlan.vue'
import { isSample, type Plan } from '../../domain/issueReview'
import { stepTask } from '../../application/evaluations'
import {
  responsibilities,
  type Responsibility,
  edition,
  type Command,
  type Origin,
  type Repair,
} from '../../domain/issues'
import { roles, type Role } from '../../domain/model'
import { editPath, usePath } from '../agent/shared'
const s = useSession(),
  route = useRoute(),
  router = useRouter()
import {
  center,
  issuesPath as path,
  reportPath,
  reportFilters,
  reportFilterKeys,
  checkedQuery,
  invalidLocation,
} from '../../app/evaluationRoutes'
const arg = (key: string) => String(route.query[key] ?? '')
const source = computed<Origin | undefined>(() =>
  arg('run')
    ? { kind: '评测', run: arg('run'), row: arg('row'), ref: arg('ref') }
    : arg('turn')
      ? {
          kind: arg('failure') ? '执行失败' : '反馈',
          app: arg('app'),
          turn: arg('turn'),
          ref: arg('ref'),
        }
      : undefined,
)
const data = shallowRef<Awaited<ReturnType<typeof issueBoard>>>()
const d = computed(() => data.value?.detail),
  i = computed(() => d.value?.issue)
const plan = ref<Plan>()
const dirty = computed(() => JSON.stringify(i.value?.plan) !== JSON.stringify(plan.value))
const governance = computed(() =>
  s.data?.paperIssues?.find(
    (x) => x.library === i.value?.original.library && x.issueId === i.value.governanceId,
  ),
)
const error = ref(''),
  busy = ref(false),
  question = ref(''),
  expected = ref(''),
  evidence = ref(''),
  base = ref(''),
  owner = ref<Role>('a'),
  responsibility = ref<Responsibility>(),
  note = ref(''),
  kind = ref<Repair>('策略修订')
const link = (id: string, keepFilters = false) => ({
  path,
  query: {
    id,
    library: route.query.library,
    app: route.query.app,
    ...(keepFilters ? reportFilters(route.query) : {}),
  },
})
const run = (id: string) => ({ path: center, query: { taskId: id } })
const back = computed(() => {
  const o = i.value?.source,
    v = d.value?.info
  if (!o || !v) return undefined
  if (o.kind === '评测')
    return i.value!.creator === s.role
      ? {
          path: reportPath(o.run),
          state: { reviewSample: isSample(o.row) ? o.row : null },
          query: {
            case: isSample(o.row) ? undefined : o.row,
            library: route.query.library,
            app: route.query.app,
            ...reportFilters(route.query),
          },
        }
      : undefined
  if (o.kind === '反馈')
    return { path: '/operation/feedback', query: { locate: o.ref, detail: v.answer } }
  if (v.own)
    return {
      path: usePath(o.app, '对话', v.sdk ? 'sdk' : '').split('?')[0],
      query: { issueTurn: o.turn, sdk: v.sdk ? '1' : undefined },
    }
  return undefined
})
let seq = 0
onBeforeUnmount(() => seq++)
async function refresh() {
  const id = i.value?.id,
    n = note.value,
    p = plan.value,
    keepPlan = dirty.value
  const fields = [question.value, expected.value, evidence.value]
  await load(true)
  if (id && i.value?.id === id) {
    note.value = n
    if (keepPlan) plan.value = p
    if (!i.value.reviewed) [question.value, expected.value, evidence.value] = fields
  }
}
async function load(retain = false) {
  const n = ++seq
  if (!retain) data.value = undefined
  question.value = expected.value = evidence.value = note.value = base.value = error.value = ''
  if (!s.data) return
  try {
    const q = checkedQuery(route.query)
    if (
      Object.keys(q).some(
        (k) =>
          ![
            'library',
            'app',
            'id',
            'turn',
            'run',
            'row',
            'ref',
            'failure',
            ...(q.run || q.id ? reportFilterKeys : []),
          ].includes(k),
      ) ||
      (q.id && (q.turn || q.run)) ||
      (q.run && (!q.ref || !q.row || q.turn)) ||
      (q.turn && (!q.app || !q.ref)) ||
      (q.failure && (!q.turn || q.failure !== '1')) ||
      (q.row && !q.run) ||
      (q.ref && !q.turn && !q.run)
    )
      throw Error(invalidLocation)
    const value = await issueBoard(s.data.context, arg('id'), source.value, {
      library: q.library,
      app: q.app,
    })
    if (seq !== n) return
    if (
      q.id &&
      Object.keys(reportFilters(route.query)).length &&
      value.detail?.issue.source.kind !== '评测'
    )
      throw Error(invalidLocation)
    data.value = { ...value, rows: value.rows.filter((row) => row.state !== '不可用') }
    const v = value.detail
    plan.value = v?.issue.plan || value.preview?.suggestion
    if (!v) return
    owner.value = v.issue.owner
    responsibility.value = v.issue.responsibility
    kind.value = v.info.simulation ? '模拟注入' : v.info.annotation ? '标注争议' : '策略修订'
    question.value = v.issue.draft?.question || ''
    expected.value = v.issue.draft?.expected || ''
    evidence.value = v.issue.draft?.evidence || ''
    base.value = v.options[0]?.id || ''
  } catch (e) {
    if (seq === n) {
      error.value = (e as Error).message
      data.value = undefined
    }
  }
}
watch(
  () =>
    JSON.stringify([
      route.fullPath,
      s.data?.context,
      s.data?.authRevision,
      s.data?.traceAccess,
      s.data?.knowledge.accessRevision,
      s.data?.knowledge.libraries.map((x) => [x.id, x.level, x.revision, x.state]),
      s.data?.agents.map((a) => [a.id, a.level, a.version]),
    ]),
  () => load(),
  { immediate: true },
)
async function submit(cmd?: Command) {
  if (busy.value || !s.data) return
  busy.value = true
  const n = seq
  try {
    if (!cmd) {
      const id = await registerIssue(s.data.context, source.value!, plan.value)
      if (seq === n) await router.replace(link(id, true))
    } else {
      const ctx = s.data.context,
        issue = i.value!
      const drill = cmd.op === '验证' && d.value?.info.exercise
      await actIssue(ctx, issue.id, issue.revision, cmd)
      if (drill) {
        const next = (await issueBoard(ctx, issue.id)).detail?.issue.retest
        if (next && next.by === ctx.role) await stepTask(ctx, next.run, 1)
      }
      if (seq === n) await load(true)
    }
  } catch (e) {
    if (seq === n) {
      error.value = (e as Error).message
      if (/权限|原记录|授权|会话/.test(error.value)) data.value = undefined
    }
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="issues stack">
    <header class="line">
      <RouterLink
        :to="
          data && source?.kind === '评测'
            ? {
                path: reportPath(source.run),
                state: { reviewSample: isSample(source.row) ? source.row : null },
                query: {
                  case: isSample(source.row) ? undefined : source.row,
                  library: route.query.library,
                  app: route.query.app,
                  ...reportFilters(route.query),
                },
              }
            : data
              ? { path: center, query: { library: route.query.library, app: route.query.app } }
              : center
        "
        aria-label="返回评测工作区"
        class="icon-btn"
        ><ArrowLeft
      /></RouterLink>
      <h1>问题跟踪</h1>
      <span>共 {{ data?.rows.length || 0 }} 条</span>
      <button class="action" @click="refresh"><RefreshCw />刷新</button>
    </header>
    <p v-if="error" role="alert">{{ error }} <RouterLink :to="path">查看列表</RouterLink></p>
    <div v-if="data" class="grid">
      <aside class="panel stack">
        <b>问题列表</b>
        <RouterLink
          v-for="row in data.rows"
          :key="row.id"
          :to="link(row.id)"
          :class="{ selected: row.id === i?.id }"
        >
          <strong>{{ row.state }}</strong> · {{ row.id.slice(0, 8) }}
          <p>{{ row.label }}</p>
          <small v-if="row.owner">{{ roles[row.owner] }}</small>
        </RouterLink>
        <p v-if="!data.rows.length">暂无问题</p>
      </aside>
      <section class="stack" :aria-busy="busy">
        <article v-if="data.preview" class="panel stack">
          <h2>登记{{ source?.kind }}问题</h2>
          <b>{{ safeText(data.preview.question ?? '') }}</b>
          <p>{{ data.preview.detail }}</p>
          <template v-if="plan && data.preview.suggestion">
            <b>隔离演练 · {{ arg('row').split('/').at(-1) }} · {{ data.preview.module }}</b>
            <IssuePlan :plan="plan" @change="plan = $event" />
            <p>建议核查 · {{ data.preview.next }}</p>
            <small>保留原执行，演练单单独跟踪，不改变正式成绩。</small>
          </template>
          <small v-else-if="source?.kind === '评测'"
            >保留原任务和本次失败记录，另建复测任务。</small
          >
          <small v-else>仅关联原记录。提问经过脱敏和复核后才能入集。</small>
          <button class="action primary" :disabled="busy" @click="submit()">登记问题</button>
        </article>
        <template v-else-if="i && d">
          <article class="panel stack">
            <div class="line">
              <h2>{{ i.source.kind }} · {{ i.id.slice(0, 8) }}</h2>
              <strong>{{ data.rows.find((row) => row.id === i?.id)?.state }}</strong>
              <RouterLink v-if="back" :to="back">查看原记录 ↗</RouterLink>
            </div>
            <small
              >{{ edition(i.original) }} · {{ i.source.kind === '评测' ? i.source.row + ' · ' : ''
              }}{{ i.source.ref }}</small
            >
            <b>{{ safeText(d.info.question ?? '') }}</b>
            <RouterLink v-if="governance" :to="governance.path"
              >知识复核 · {{ governance.issueId }} ↗</RouterLink
            >
            <details>
              <summary>首轮记录</summary>
              <p>{{ d.info.detail }}</p>
            </details>
            <p v-if="!d.audited" role="alert">审计与回执不一致。请核对处理记录，禁止重复关单。</p>
            <small v-else-if="i.receipt">回执已核对 · {{ i.receipt }}</small>
            <p v-if="i.source.kind === '反馈'">
              原轮次 {{ i.source.turn }} · 原回答 {{ d.info.answer }}
            </p>
            <div class="line">
              责任环节
              <select
                aria-label="责任环节"
                v-model="responsibility"
                :disabled="!!i.outcome || !!i.tests || !!i.retest"
              >
                <option :value="undefined" disabled>请选择责任环节</option>
                <option v-for="x in responsibilities" :key="x">{{ x }}</option>
              </select>
              处理人
              <select
                v-model="owner"
                aria-label="处理人"
                :disabled="!!i.outcome || !!i.tests || !!i.retest"
              >
                <option v-for="r in d.choices" :key="r" :value="r">{{ roles[r] }}</option>
              </select>
              <button
                v-if="!i.outcome && !i.tests && !i.retest"
                :disabled="busy || (owner === i.owner && responsibility === i.responsibility)"
                class="action"
                @click="submit({ op: '分派', owner, responsibility })"
              >
                分派
              </button>
            </div>
          </article>
          <article v-if="plan" class="panel stack">
            <h2>归因与验收条件</h2>
            <IssuePlan
              :plan="plan"
              :locked="!!i.outcome || i.owner !== s.role || !d.audited"
              @change="plan = $event"
            />
            <p v-if="i.highRisk" class="bad">
              {{
                i.contained
                  ? '已隔离风险，继续检查相关回归'
                  : '高风险 · 请先收窄回答，核对同库、同模板和同规则的影响。'
              }}
            </p>
            <template
              v-if="
                d.audited &&
                (i.drill || dirty || (i.highRisk && !i.contained)) &&
                ((!i.outcome && i.owner === s.role) || (i.outcome && i.drill))
              "
            >
              <textarea
                aria-label="处理意见"
                placeholder="填写本次操作依据或验收意见，勿含个人信息"
                v-model="note"
                :disabled="busy"
              />
              <button
                v-if="i.outcome"
                class="action"
                :disabled="busy || !note.trim()"
                @click="submit({ op: '重开', note })"
              >
                重开问题
              </button>
              <button
                v-else-if="dirty"
                class="action"
                :disabled="busy || !note.trim()"
                @click="submit({ op: '修订归因', plan, note })"
              >
                保存归因与条件
              </button>
              <button
                v-else-if="i.highRisk && !i.contained"
                class="action"
                :disabled="busy || !note.trim()"
                @click="submit({ op: '隔离风险', note })"
              >
                {{ i.drill ? '隔离演练风险' : '限制受影响研究的回答' }}
              </button>
            </template>
            <p v-if="dirty">请先保存修订，重新核对验收条件。</p>
          </article>
          <article v-if="i.drill" class="panel stack">
            <IssueTrials
              :key="i.id"
              :drill="i.drill"
              :closed="!!i.outcome"
              :locked="dirty || !d.audited || i.owner !== s.role"
              :note="note"
              :busy="busy"
              @submit="submit"
            />
          </article>
          <article
            v-if="
              !i.outcome &&
              i.owner === s.role &&
              i.source.kind !== '评测' &&
              !d.info.simulation &&
              !i.reviewed
            "
            class="panel stack"
          >
            <h2>脱敏与复核</h2>
            <p>改写问题，移除姓名、联系方式与业务标识。保存草稿后核对语义和预期答案。</p>
            <textarea aria-label="脱敏问题" placeholder="脱敏问题" v-model="question" />
            <input v-model="expected" aria-label="预期关键词" placeholder="预期关键词，用 | 分隔" />
            <select v-model="evidence" aria-label="预期证据">
              <option value="">选择预期证据</option>
              <option v-for="doc in d.docs" :key="doc.key" :value="doc.key">
                {{ doc.name }} · {{ doc.key }}
              </option>
            </select>

            <button
              class="action"
              :disabled="busy"
              @click="submit({ op: '脱敏', question, expected, evidence })"
            >
              保存脱敏草稿
            </button>
            <template v-if="i.draft">
              <label
                >全量基线
                <select v-model="base">
                  <option v-for="o in d.options" :key="o.id" :value="o.id">
                    {{ o.name }} · {{ o.total }} 题 · {{ o.id.slice(0, 8) }}
                  </option>
                </select></label
              >
              <RouterLink v-if="!base" :to="center">请先在原版本完成基线评测 ↗</RouterLink>
              <input
                :disabled="busy"
                v-model="note"
                placeholder="脱敏复核意见"
                aria-label="脱敏复核意见"
              />
              <button
                class="action primary"
                :disabled="
                  busy ||
                  !base ||
                  !note.trim() ||
                  question !== i.draft.question ||
                  expected !== i.draft.expected ||
                  evidence !== i.draft.evidence
                "
                @click="submit({ op: '复核', note, baseline: base })"
              >
                确认已脱敏并入集
              </button>
            </template>
          </article>
          <article v-if="d.info.failed" class="panel stack">
            <h2>{{ d.info.exercise ? 'B01 · E1 引用定位演练' : '原答与复测' }}</h2>
            <p v-if="d.info.exercise">
              正式版第 3 页的 E1 被替换为初稿第 12
              页。核对原文后填写处理意见，关联变更并执行原题复测。
            </p>
            <div class="comparison">
              <section
                v-for="(v, j) in [d.info.initial, d.info.failed, d.retest?.summary ?? d.comparison]"
                :key="j"
                v-show="v"
              >
                <template v-if="v">
                  <b>{{
                    ['原始任务', i.source.kind === '反馈' ? '原问答' : '失败记录', '同题复测'][j]
                  }}</b>
                  <strong :class="{ bad: v.status === '未通过' || v.status === '失败' }">{{
                    v.total ? '匹配 ' + v.matches + '/' + v.total : (v.status ?? '用户反馈')
                  }}</strong>
                  <small>{{ v.run.slice(0, 8) }}{{ v.status ? ' · ' + v.status : '' }}</small>
                  <small v-if="v.governance">治理 · {{ v.governance }}</small>
                  <p v-if="v.failure" class="bad">{{ v.failure }}</p>
                  <div v-for="x in v.links" :key="x.name" :class="{ bad: x.error }">
                    {{ x.name }} · {{ x.title }} v{{ x.v }} · 第 {{ x.page }} 页
                  </div>
                  <details v-if="v.text">
                    <summary>查看原答</summary>
                    <p>{{ v.text }}</p>
                  </details>
                  <RouterLink
                    v-if="
                      i.source.kind === '评测' &&
                      (j === 2 ? (i.retest?.by ?? i.tests?.by) : i.creator) === s.role
                    "
                    :to="{ path: reportPath(v.run), query: { case: i.source.row } }"
                    >查看报告 ↗</RouterLink
                  >
                </template>
              </section>
            </div>
            <p v-if="d.comparison && i.source.kind === '反馈'">
              脱敏后题干和复核标准已变化，仅供对照，不可直接比较评分。
            </p>
            <p v-else-if="d.retest && !d.retest.comparable" class="bad">
              题目、标准或评分口径已变化，不可直接比较。
            </p>
            <p v-else-if="d.retest && !d.retest.passed">复测尚未通过，问题继续跟踪。</p>
            <RouterLink
              v-if="i.retest?.by === s.role && d.retest?.state === '运行中'"
              :to="run(i.retest.run)"
              >继续复测 ↗</RouterLink
            >
            <RouterLink
              v-if="
                i.source.kind === '评测' &&
                i.creator === s.role &&
                (i.retest?.by ?? i.tests?.by) === s.role
              "
              :to="{
                path: reportPath(i.retest?.run ?? i.tests!.single),
                query: { case: i.source.row, other: i.source.run },
              }"
              >并排查看回答、证据和执行节点 ↗</RouterLink
            >
          </article>
          <article
            v-if="!i.drill && d.audited && !dirty && (!i.highRisk || i.contained || i.outcome)"
            class="panel stack"
          >
            <div class="line">
              <h2>修订与验证</h2>
              <small>当前 {{ edition(d.current) }}</small>
            </div>
            <p v-if="i.reviewed">已复核入集 · {{ safeText(i.draft?.question ?? '') }}</p>
            <p v-if="d.info.initial">
              基线 {{ d.info.initial.run.slice(0, 8) }} · B01 原题通过 · 正式评分保留
            </p>
            <p v-else-if="i.baseline">
              基线 {{ i.baseline.run.slice(0, 8) }} · 原通过 {{ i.baseline.passed.length }} 题
            </p>
            <p v-if="i.fix">
              {{ i.fix.kind }} · {{ i.fix.from }} → {{ i.fix.to }}<br />{{ i.fix.note }}
            </p>
            <p v-if="d.info.simulation && !d.info.exercise">
              {{
                d.info.restored ? '已找到未注入的成功记录' : '请返回原记录并原题重试'
              }}。仅记模拟恢复。
            </p>
            <p v-if="d.info.annotation">
              已核验补充标注 {{ d.info.annotation }}，重新标注保留首轮评分。
            </p>
            <template v-if="i.tests && d.results">
              <div v-if="i.tests.by === s.role" class="line">
                <RouterLink :to="run(i.tests.single)"
                  >同题复测 · {{ d.results.single }} ↗</RouterLink
                >
                <RouterLink :to="run(i.tests.full)">全量回归 · {{ d.results.full }} ↗</RouterLink>
              </div>
              <p v-if="d.results.reason">
                {{ d.results.reason }}。<template
                  v-if="d.results.single === '已暂停' || d.results.full === '已暂停'"
                  >打开暂停的任务，点击“继续”。</template
                >
              </p>
              <p class="bad" v-if="d.results.risks.length">
                新增高风险 · {{ d.results.risks.join('、') }}，处置记录不能替代重新验证。
              </p>
              <b>新增退化 · {{ d.results.lost.length }} 题</b>
              <div v-for="row in d.results.lost" :key="row.attempt" class="line">
                <RouterLink
                  :to="{
                    path: reportPath(i.tests.full),
                    query: { case: row.id },
                  }"
                  >{{ row.id }}</RouterLink
                >
                <span>{{ row.decision || '待处置' }}</span>
                <button
                  v-if="!row.decision && !i.outcome && i.owner === s.role"
                  class="action"
                  :disabled="busy || !note.trim()"
                  @click="submit({ op: '处置', note, attempt: row.attempt })"
                >
                  记录处置
                </button>
              </div>
            </template>
            <template v-if="i.outcome || i.owner === s.role">
              <textarea
                v-model="note"
                :disabled="busy"
                aria-label="操作理由"
                placeholder="填写变更依据、退化处置或审批理由，请勿包含个人信息"
              />
              <button
                v-if="i.outcome"
                class="action"
                :disabled="busy || !note.trim()"
                @click="submit({ op: '重开', note })"
              >
                重开问题
              </button>
              <template v-else>
                <div
                  class="line"
                  v-if="(i.baseline || d.info.simulation) && !(d.info.exercise && i.fix)"
                >
                  <select v-model="kind" aria-label="变更类型">
                    <option v-if="d.info.simulation">模拟注入</option>
                    <template v-else
                      ><option>策略修订</option>
                      <option>知识修订</option>
                      <option v-if="d.info.annotation">标注争议</option></template
                    >
                  </select>
                  <RouterLink
                    v-if="kind === '策略修订' && d.current.app"
                    :to="editPath(d.current.app)"
                    >应用配置 ↗</RouterLink
                  >
                  <RouterLink
                    v-if="kind === '知识修订'"
                    :to="'/knowledge/' + d.current.library + '/home'"
                    >知识库 ↗</RouterLink
                  >
                  <button
                    class="action"
                    :disabled="busy || !note.trim()"
                    @click="submit({ op: '变更', kind, note })"
                  >
                    关联变更
                  </button>
                </div>
                <div v-if="i.fix" class="line">
                  <button
                    v-if="d.info.exercise && !d.retest?.passed"
                    class="action primary"
                    :disabled="busy || d.retest?.state === '运行中'"
                    @click="submit({ op: '验证' })"
                  >
                    恢复 E1 并复测
                  </button>
                  <button
                    v-if="['策略修订', '知识修订'].includes(i.fix.kind)"
                    class="action"
                    :disabled="busy"
                    @click="submit({ op: '验证' })"
                  >
                    {{ i.tests ? '重新创建验证任务' : '创建复测和回归任务' }}
                  </button>
                  <button
                    class="action primary"
                    :disabled="
                      busy ||
                      !note.trim() ||
                      !!d.results?.reason ||
                      (d.info.exercise && !d.retest?.passed) ||
                      (!i.tests && ['策略修订', '知识修订'].includes(i.fix.kind))
                    "
                    @click="submit({ op: '关闭', note })"
                  >
                    人工确认关闭
                  </button>
                </div>
              </template>
            </template>
          </article>
          <article class="panel stack">
            <h2>处理记录</h2>
            <div v-for="(e, j) in i.events" :key="j">
              <small>{{ new Date(e.at).toLocaleString() }} · {{ roles[e.by] }}</small>
              <p>{{ e.text }}</p>
            </div>
          </article>
        </template>
        <article v-else class="panel stack">
          <h2>选择一条问题查看处理进度</h2>
          <p>
            从正式点踩反馈、失败轮次或评测报告的错题中点击“跟踪问题”。同一条记录再次进入会定位已有问题。
          </p>
        </article>
      </section>
    </div>
  </div>
</template>
<style scoped>
.comparison {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr));
  gap: 12px;
}
.comparison section {
  background: #f5f8fc;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 14px;
  display: grid;
  align-content: start;
  gap: 8px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.comparison strong {
  font-size: 19px;
  color: #12684f;
}
.comparison .bad,
.bad {
  color: #ae381d;
}

.issues {
  max-width: 1250px;
  margin: auto;
  padding: 24px;
  overflow-wrap: anywhere;
}
.grid {
  display: grid;
  grid-template-columns: minmax(230px, 28%) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.panel {
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: white;
}
.line {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
header button {
  margin-left: auto;
}
h1,
h2,
p {
  margin: 0;
}
h1 {
  font-size: 23px;
}
h2 {
  font-size: 17px;
}
p,
small,
span {
  color: var(--secondary);
  line-height: 1.65;
}
a,
strong {
  color: var(--accent);
}
aside a {
  display: block;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
}
.selected {
  border-color: var(--accent);
  background: var(--aside);
}
input,
select,
textarea {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 10px;
  max-width: 100%;
  font: inherit;
}
textarea {
  min-height: 74px;
  resize: vertical;
}
.action {
  align-self: flex-start;
}
summary {
  cursor: pointer;
}
[role='alert'] {
  color: #ab3725;
}
@media (max-width: 760px) {
  .grid {
    display: flex;
    flex-direction: column-reverse;
    align-items: stretch;
  }
  .issues,
  .panel {
    padding: 12px;
  }
}
</style>
