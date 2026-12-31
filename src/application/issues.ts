import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { validate, type Context } from './service'
import { canInspectAgent, viewTurn, canListPaperTurn } from './agentAnswers'
import { agents, official, access } from '../domain/agents'
import { canViewTurn } from '../domain/citations'
import { roles, type Meta, type Role } from '../domain/model'
import { libraryLevel } from '../domain/knowledge'
import { presetId } from '../domain/paperSources'
import { paperShelf } from './paperLinks'
import { sensitiveHit } from '../domain/system'
import { catalog, targets, key, dataset, save } from './evaluations'
import {
  latest,
  scoreCase,
  parseCases,
  datasetKey,
  validateRules,
  type Target,
  type Dataset,
  type Run,
  type Case,
} from '../domain/evaluations'
import type { Snapshot } from '../domain/evaluationReport'
import {
  responsibilities,
  identity,
  edition,
  baseline,
  regression,
  type Origin,
  type Issue,
  type Command,
} from '../domain/issues'

import { drillSource } from './paperTracking'
import {
  blocker,
  changeLabel,
  checkRelated,
  isSample,
  latestTrial,
  recordTrial,
  type Plan,
} from '../domain/issueReview'
import { risk } from '../domain/issues'
import { syncPaperHold } from './paperQuestions'
import { readRetrieval } from './readRetrieval'
import { nodeName } from '../domain/diagnosis'
import { canReadSnapshot, canReadStandard } from './evaluations'
type Table = ReadTable | WriteTable
type Book = Awaited<ReturnType<typeof catalog>>
const index = (m: Meta) => [m.epoch, 'evaluationIssues']
const handlers: Role[] = ['a', 'editor']
function check(ok: unknown, msg = '原记录或材料不可用，请检查权限及版本'): asserts ok {
  if (!ok) throw Error(msg)
}
async function list(m: Meta, t: Table, ctx: Context): Promise<Issue[]> {
  validate(m, ctx)
  check(handlers.includes(ctx.role), '无问题处理权限')
  return (await t('meta').get(index(m))) ?? []
}
function read(m: Meta, t: Table, role: Role, id: string) {
  return t('meta').get(key({ epoch: m.epoch, role }, id))
}
async function snapshot(m: Meta, t: Table, role: Role, id: string): Promise<Snapshot> {
  const task: Run = await read(m, t, role, 'run/' + id)
  if (task) return { task, dataset: dataset(await read(m, t, role, 'index'), task.dataset) }
  const saved: Snapshot = await read(m, t, role, 'archive/' + id)
  check(saved?.legacy)
  const entry = (await read(m, t, role, 'archive')).find((x: { id: string }) => x.id === id)
  check(entry && (entry.access === undefined || entry.access === m.knowledge.accessRevision))
  saved.task.target = entry.target
  return saved
}
const same = (a: Target, b: Target) =>
  a.app === b.app && a.library === b.library && a.version === b.version && a.scope === b.scope
function permitted(m: Meta, r: Role, v: Target) {
  if (
    !handlers.includes(r) ||
    !m.sessions[r].active ||
    !m.directory?.people.some((p) => p.id === r && p.enabled)
  )
    return false
  const app = agents(m).find((a) => a.id === v.app)
  if (v.app && (!app || !canInspectAgent(app, r))) return false
  const current = targets(m, r).targets.find(
    (x) => x.app === v.app && x.library === v.library && x.version === v.version,
  )
  if (!current) return false
  if (current.scope === v.scope) return true
  if (v.kind === '科研') return canReadSnapshot(current, v)
  // A newer library may add items. It must not expose a removed or inaccessible source.
  const [, before, owner] = JSON.parse(v.scope),
    [, after, now] = JSON.parse(current.scope)
  return owner === now && before.every((id: string) => after.includes(id))
}
function attemptSummary(task: Run, row: string, ref?: string) {
  const r = task.rows.find((x) => x.id === row)
  const a = r && (ref ? r.attempts.find((v) => v.id === ref) : latest(r))
  const out = a?.output,
    paper = out?.paper,
    checks = paper?.verification?.checks
  const trace = out?.checksTrace || out?.trace || a?.failure
  const failure = trace?.nodes.find((x) => x.state === '失败' || x.state === '拦截')
  return {
    run: task.id,
    status:
      ref && a && r && a !== latest(r)
        ? a.error
          ? ('失败' as const)
          : ('未通过' as const)
        : r?.status,
    ref: a?.id,
    text: out?.text || a?.error,
    governance: paper?.answer?.decision?.status,
    failure: failure ? failure.name + ' · ' + failure.detail : a?.error,
    matches: checks?.filter((v, j) => !v.error && out?.sources[j]?.path === v.actual?.path).length,
    total: checks?.length,
    links: out?.sources.map((v, j) => ({
      name: paper?.answer?.facts[j]?.id || String(j + 1),
      title: v.title,
      page: v.page,
      v: v.v,
      error: checks?.[j]?.error,
    })),
  }
}
type Evidence = {
  drillInfo?: Awaited<ReturnType<typeof drillSource>>
  exercise?: boolean
  initial?: ReturnType<typeof attemptSummary>
  failed?: ReturnType<typeof attemptSummary>
  target: Target
  question: string
  detail: string
  simulation: boolean
  restored?: string
  annotation?: string
  batch?: Snapshot
  answer?: string
  own?: boolean
  sdk?: boolean
}
async function evidence(
  m: Meta,
  t: Table,
  r: Role,
  creator: Role,
  o: Origin,
  original?: Target,
): Promise<Evidence> {
  if (o.kind === '评测') {
    const batch = await snapshot(m, t, creator, o.run)
    const { task, dataset: d } = batch
    check(
      canReadStandard(m, r, d) &&
        permitted(m, r, task.target) &&
        (!original || same(original, task.target)),
    )
    if (isSample(o.row)) {
      check(
        targets(m, r).targets.some(
          (x) => same(x, task.target) && x.revision === task.target.revision,
        ),
        '原记录版本或权限已变化',
      )
      const drillInfo = await drillSource(m, t, creator, task, o.ref, o.row)
      return {
        target: task.target,
        batch,
        simulation: true,
        drillInfo,
        question: d.rows.find((q) => q.id === 'B01')!.question,
        detail: drillInfo.drill.original.answer,
      }
    }
    const i = task.rows.findIndex((x) => x.id === o.row),
      row = task.rows[i]
    const a = row?.attempts.find((x) => x.id === o.ref)
    check(
      a &&
        (!a.output
          ? !!a.error
          : Object.values(a.checks).includes(false) ||
            (batch.legacy && a.output.paper && !a.output.paper.pass)),
      '仅可登记失败或未通过的尝试',
    )
    const simulation = task.mode === '模拟注入' && task.inject === o.row
    let restored: string | undefined
    let initial: ReturnType<typeof attemptSummary> | undefined
    if (simulation) {
      const base = await snapshot(m, t, creator, task.source!)
      const original = base.task.rows
        .find((r) => r.id === o.row)
        ?.attempts.find((x) => x.id === task.sourceAttempts?.[i])
      check(same(task.target, base.task.target) && original)
      if (task.exercise) initial = attemptSummary(base.task, o.row, original.id)
      if (
        original.output?.sources.length &&
        scoreCase(
          d.rows.find((q) => q.id === o.row)!,
          original.output,
          ['引用'],
        ).引用
      )
        restored = base.task.id + ' / ' + original.id
    }
    return {
      target: task.target,
      batch,
      question: d.rows.find((q) => q.id === o.row)!.question,
      detail: a.error || a.output?.text || '未通过',
      simulation,
      exercise: !!task.exercise,
      initial,
      failed: attemptSummary(task, o.row, a.id),
      restored,
      annotation: !simulation ? a.output?.paper?.review?.revision : undefined,
    }
  }
  const app = agents(m).find((a) => a.id === o.app)
  const turn = app?.turns.find((x) => x.id === o.turn)
  check(
    app &&
      turn &&
      official(turn) &&
      canListPaperTurn(m, r, app, turn) &&
      canInspectAgent(app, r) &&
      canViewTurn(m, r, turn, app),
  )
  const library = turn.paper?.library || turn.sources[0]?.library
  const target =
    original ??
    targets(m, r).targets.find(
      (x) => x.app === o.app && x.version === turn.version && (!library || library === x.library),
    )
  check(target && target.version === turn.version && permitted(m, r, target))
  const common = {
    target,
    question: turn.question,
    own: r === turn.user,
    sdk: turn.channel === 'SDK',
  }
  if (o.kind === '反馈') {
    const f = turn.feedback
    check(turn.state === '已完成' && turn.answerId && f && f.id === o.ref && !f.positive)
    const safe = viewTurn(m, r, turn, app)
    const trace = safe.paper?.execution ?? safe.localExecution
    const failure = trace?.nodes.find((n) => ['失败', '拦截', '降级'].includes(n.state))
    return {
      ...common,
      failed: {
        run: turn.answerId,
        status: undefined,
        ref: turn.id,
        text: safe.answer,
        governance: safe.paper?.decision?.status,
        failure: failure && failure.name + ' · ' + failure.detail,
        matches: undefined,
        total: undefined,
        links: safe.sources.map((s, j) => ({
          name: safe.paper?.facts[j]?.id || String(j + 1),
          title: s.title,
          page: s.page,
          v: s.v,
          error: undefined,
        })),
      },
      answer: turn.answerId,
      detail: f.categories.join('、') + ' ' + f.note,
      simulation: false,
    }
  }
  const failure = turn.failures?.find((x) => String(x.attempt) === o.ref)
  check(failure)
  return {
    ...common,
    detail: failure.fault,
    simulation: failure.simulated,
    restored: turn.state === '已完成' && turn.attempt > failure.attempt ? turn.answerId : undefined,
  }
}
const receiptKey = (m: Meta, i: Issue) => [m.epoch, 'issue-acceptance-v1', i.id]
async function receiptMatches(m: Meta, t: Table, i: Issue) {
  const saved = await t('meta').get(receiptKey(m, i))
  if (!i.receipt && !saved) return true
  const last = i.events.at(-1)
  return !!(
    saved &&
    saved.token === i.receipt &&
    saved.revision === i.revision &&
    saved.outcome === i.outcome &&
    saved.by === last?.by &&
    saved.at === last?.at &&
    saved.text === last?.text &&
    i.events.length === i.revision
  )
}
async function inspect(m: Meta, t: Table, r: Role, i: Issue) {
  check(permitted(m, r, i.original))
  const e = await evidence(m, t, r, i.creator, i.source, i.original)
  const choices = handlers.filter((x) => permitted(m, x, i.original))
  const scope = targets(m, r)
  const current = scope.targets
    .filter((x) => x.app === i.original.app && x.library === i.original.library)
    .at(-1)!
  const library = scope.libraries.find((l) => l.id === current.library)!
  let docs = library.docs
  if (library.research && library.id !== presetId && !e.batch) {
    const owner = agents(m).find((a) => a.id === current.app)?.owner ?? r
    const shelf = await paperShelf(m, t, r, library.id, owner)
    docs = shelf.editions.map((x) => ({ key: x.id + '@' + x.n, name: x.name }))
  } else if (!library.research) {
    const [, allowed] = JSON.parse(current.scope)
    docs = docs.filter((x) => allowed.includes(x.key))
  }
  check(!i.draft?.evidence || docs.some((x) => x.key === i.draft!.evidence), '原证据已失效或不可用')
  const { batch, drillInfo, ...info } = e
  if (i.drill)
    check(
      drillInfo && JSON.stringify(i.drill.original) === JSON.stringify(drillInfo.drill.original),
      '原记录已变化，请核对',
    )
  const audited = await receiptMatches(m, t, i)
  const c: Book = (await read(m, t, r, 'index')) ?? { datasets: [], tasks: [] }
  const options = c.tasks.filter(
    (x) =>
      x.state === '已完成' &&
      same(i.original, x.target) &&
      !['模拟注入', '回放评分'].includes(x.mode) &&
      !x.issueId,
  )
  const test = i.tests
  let results, comparison
  if (test) {
    check(i.fix && permitted(m, r, i.fix.target))
    const one = await snapshot(m, t, test.by, test.single),
      all = await snapshot(m, t, test.by, test.full)
    check(
      one.task.issueId === i.id &&
        all.task.issueId === i.id &&
        same(one.task.target, i.fix.target) &&
        same(all.task.target, i.fix.target),
    )
    check(canReadStandard(m, r, one.dataset) && canReadStandard(m, r, all.dataset))
    comparison = attemptSummary(
      one.task,
      i.source.kind === '评测' ? i.source.row : one.task.rows[0].id,
    )
    const base = i.baseline && (await snapshot(m, t, i.baseline.by, i.baseline.run))
    check(base, '缺少原始对照')
    results = regression(i, one.task, all.task, base.task)
    const original = i.source
    const expected =
      original.kind === '评测' ? base.dataset.rows.find((x) => x.id === original.row) : i.draft
    const full = original.kind === '评测' ? base.dataset.rows : [...base.dataset.rows, i.draft]
    if (
      !expected ||
      JSON.stringify([expected]) !== JSON.stringify(one.dataset.rows) ||
      JSON.stringify(full) !== JSON.stringify(all.dataset.rows) ||
      JSON.stringify(base.task.rules) !== JSON.stringify(all.task.rules)
    )
      results.reason = '题干或标准变化，不可直接比较，请在新口径下重建对照'
  }
  let retest
  if (i.retest) {
    check(i.fix && info.exercise && batch && permitted(m, r, i.fix.target))
    const { task, dataset: d } = await snapshot(m, t, i.retest.by, i.retest.run)
    const q = d.rows.find((q) => q.id === 'B01')
    const sameQuestion =
      JSON.stringify(q) === JSON.stringify(batch.dataset.rows.find((q) => q.id === 'B01'))
    check(
      task.issueId === i.id &&
        task.id !== batch.task.id &&
        !task.source &&
        !task.remote &&
        same(task.target, i.original) &&
        task.rows.length === 1 &&
        task.rows[0].id === 'B01',
    )
    const comparable =
      sameQuestion &&
      task.policy === batch.task.policy &&
      JSON.stringify(task.rules) === JSON.stringify(batch.task.rules)
    const summary = attemptSummary(task, 'B01')
    const passed =
      comparable &&
      task.state === '已完成' &&
      summary.status === '通过' &&
      summary.matches === 3 &&
      summary.total === 3
    retest = { summary, passed, comparable, state: task.state }
  }
  return {
    issue: i,
    info,
    choices,
    current,
    docs,
    options,
    results,
    batch,
    retest,
    comparison,
    audited,
  }
}
export const issueBoard = (
  ctx: Context,
  id = '',
  origin?: Origin,
  scope: { library?: string; app?: string } = {},
) =>
  transact('readonly', async (m, t) => {
    const matches = (target: Target) =>
      (!scope.library || scope.library === target.library) &&
      (!scope.app || scope.app === target.app)
    if (scope.library || scope.app)
      check(targets(m, ctx.role).targets.some(matches), '原对象不可用')
    const all = (await list(m, t, ctx)).filter((i) => matches(i.original))
    const rows: {
      id: string
      state: string
      label: string
      owner?: Role
      governanceId?: string
    }[] = []
    let detail: Omit<Awaited<ReturnType<typeof inspect>>, 'batch'> | undefined
    const selected = origin ? all.find((x) => identity(x.source) === identity(origin))?.id : id
    for (const i of all) {
      if (![i.creator, i.owner].includes(ctx.role)) continue
      try {
        const v = await inspect(m, t, ctx.role, i)
        rows.push({
          id: i.id,
          label: [
            i.drill ? '隔离演练 · ' + i.drill.sample.split('/').at(-1) : undefined,
            i.responsibility,
            i.source.kind,
            edition(i.original),
          ]
            .filter(Boolean)
            .join(' · '),
          owner: i.owner,
          governanceId: i.governanceId,
          state: !v.audited
            ? '待核对回执'
            : i.outcome ||
              (i.drill ? latestTrial(i.drill)?.status || '待复测' : undefined) ||
              (v.retest
                ? v.retest.passed
                  ? '待确认关闭'
                  : v.retest.state === '运行中'
                    ? '复测中'
                    : '复测未通过'
                : v.info.exercise && i.fix
                  ? '待复测'
                  : i.fix?.kind || '待处理'),
        })
        if (i.id === selected)
          detail = {
            issue: i,
            audited: v.audited,
            info: v.info,
            choices: v.choices,
            current: v.current,
            docs: v.docs,
            options: v.options,
            results: v.results,
            retest: v.retest,
            comparison: v.comparison,
          }
      } catch {
        rows.push({ id: i.id, label: '原记录、权限或材料已变化，禁止关单', state: '不可用' })
      }
    }
    if (selected && !detail) check(false, '原记录、权限或材料已变化，禁止关单')
    const preview =
      origin && !selected ? await evidence(m, t, ctx.role, ctx.role, origin) : undefined
    if (preview) check(matches(preview.target), '原对象不可用')
    return {
      rows,
      detail,
      preview: preview && {
        question: preview.question,
        suggestion: preview.drillInfo?.plan,
        module: preview.drillInfo?.module,
        next: preview.drillInfo?.next,
        detail: preview.exercise ? preview.failed?.failure : preview.detail,
      },
    }
  })
function log(i: Issue, r: Role, text: string) {
  i.revision++
  i.events.push({ by: r, at: Date.now(), text })
}
export const registerIssue = (ctx: Context, o: Origin, plan?: Plan) =>
  transact('readwrite', async (m, t) => {
    const all = await list(m, t, ctx),
      r = ctx.role
    const old = all.find((x) => identity(o) === identity(x.source))
    if (old) {
      check([old.creator, old.owner].includes(r), '该记录已有其他处理人的问题单')
      await inspect(m, t, r, old)
      return old.id
    }
    const e = await evidence(m, t, r, r, o)
    const i: Issue = {
      id: crypto.randomUUID(),
      source: o,
      original: e.target,
      creator: r,
      responsibility: e.exercise
        ? '引用定位'
        : e.annotation
          ? '标注复核'
          : e.simulation
            ? '引用定位'
            : undefined,
      owner: r,
      revision: 0,
      events: [],
      decisions: {},
    }
    if (e.drillInfo) {
      const d = e.drillInfo
      const row = e.batch?.task.rows.find((x) => x.id === 'B01')
      i.governanceId = row && latest(row)?.output?.paper?.answer?.decision?.issueId
      i.drill = d.drill
      i.highRisk = d.drill.high
      i.plan = plan ? cleanPlan(m, plan, d.plan) : d.plan
      i.responsibility = d.drill.high
        ? d.drill.original.deviation.startsWith('N12')
          ? '引用定位'
          : '知识治理'
        : '检索与问答'
    } else if (e.batch && o.kind === '评测' && !e.simulation) {
      i.highRisk = risk(e.batch.task, o.row, o.ref)
      const f = e.failed
      const output = e.batch.task.rows
        .find((x) => x.id === o.row)
        ?.attempts.find((a) => a.id === o.ref)?.output
      const trace = output?.checksTrace ?? output?.trace
      i.governanceId = output?.paper?.answer?.decision?.issueId
      i.affectedWork = output?.paper?.answer?.scope?.work
      const record = trace && (await readRetrieval(ctx, trace.id, trace.retrievalVersion, { m, t }))
      const finding =
        record && 'assessment' in record ? record.assessment?.diagnosis.findings[0] : undefined
      i.plan = {
        cause: finding
          ? (finding.first ? nodeName(finding.first) : finding.kind) + ' · ' + finding.fact
          : f?.failure || (e.annotation && '冻结标准与补充标注存在差异') || '待核查失败断言',
        counter: finding?.upstream || '核对原答、原文及原始评分',
        scope: '原任务及同库、同模板、同规则的相关样本',
        acceptance: e.annotation
          ? '复核标准覆盖范围并保留原判。'
          : '同题复测与全量回归通过，无新增高风险。',
      }
    }
    if (e.exercise && e.initial) i.baseline = { run: e.initial.run, by: r, passed: ['B01'] }
    else if (e.batch && !i.drill) i.baseline = baseline(e.batch.task, r)
    log(
      i,
      r,
      '登记' +
        (i.drill ? i.drill.sample + ' 隔离演练' : o.kind) +
        ' · ' +
        edition(i.original) +
        ' · ' +
        o.ref,
    )
    await t('meta').put([i, ...all], index(m))
    return i.id
  })

function clean(m: Meta, value: string) {
  const s = value.trim()
  check(s && s.length <= 500, '请填写理由或内容，最多 500 字')
  check(
    !sensitiveHit(m, s)?.input &&
      !/(@|\d{7}|https?:|sk-|身份证|手机号|密钥)/i.test(s.replace(/[\s-](?=\d)/g, '')),
    '请先脱敏，移除个人信息和敏感内容',
  )
  return s
}
function cleanPlan(m: Meta, p: Plan, prev?: Plan): Plan {
  const field = (key: keyof Plan) => (p[key] === prev?.[key] ? p[key] : clean(m, p[key]))
  return {
    cause: field('cause'),
    counter: field('counter'),
    scope: field('scope'),
    acceptance: field('acceptance'),
  }
}
function makeSet(name: string, v: Target, rows: Case[]): Dataset {
  return {
    id: crypto.randomUUID(),
    name,
    rows,
    kind: v.kind,
    library: v.library,
    version: 1,
    published: Date.now(),
  }
}
async function createTests(m: Meta, t: WriteTable, ctx: Context, i: Issue, c: Book) {
  const b = i.baseline,
    v = i.fix?.target
  check(b && v && i.fix && ['知识修订', '策略修订'].includes(i.fix.kind), '请先关联修复版本')
  check(
    targets(m, ctx.role).targets.some((x) => same(x, v)),
    '修复版本已变化',
  )
  const { task, dataset: d } = await snapshot(m, t, b.by, b.run)
  check(same(task.target, i.original))
  const origin = i.source
  const q = origin.kind === '评测' ? d.rows.find((x) => x.id === origin.row) : i.reviewed && i.draft
  check(q, '请先脱敏并复核入集')
  const full = origin.kind === '评测' ? d.rows : [...d.rows, q]
  const schedule = async (label: string, rows: Case[]) => {
    const set = makeSet(label + ' · ' + i.id.slice(0, 8), v, rows)
    const rules =
      label === '同题复测' && origin.kind !== '评测'
        ? (['回答', '人工评审'] as Run['rules'])
        : task.rules
    validateRules(set, rules)
    c.datasets.unshift(set)
    const run: Run = {
      id: crypto.randomUUID(),
      issueId: i.id,
      target: v,
      dataset: datasetKey(set),
      rules,
      remote: task.remote,
      generate: task.generate,
      mode: v.app ? '重新执行' : '知识调试',
      name: set.name,
      version: 1,
      policy: task.policy,
      started: Date.now(),
      state: '已暂停',
      revision: 1,
      rows: rows.map((x) => ({ id: x.id, status: '待运行', attempts: [] })),
    }
    await save(ctx, t, c, run)
    return run.id
  }
  i.tests = {
    single: await schedule('同题复测', [q]),
    full: await schedule('全量回归', full),
    by: ctx.role,
  }
}
export const actIssue = (ctx: Context, id: string, rev: number, x: Command) =>
  transact('readwrite', async (m, t) => {
    const all = await list(m, t, ctx),
      r = ctx.role,
      i = all.find((x) => x.id === id)
    check(i && [i.owner, i.creator].includes(r))
    check(i.revision === rev, '问题单已更新，请刷新')
    const { info, choices, current, docs, options, results, batch, retest, audited } =
      await inspect(m, t, r, i)
    check(audited, '审计记录与回执不一致，请先核对回执')
    if (i.drill)
      check(
        ['分派', '修订归因', '隔离风险', '对照执行', '相关回归', '关闭', '重开'].includes(x.op),
        '隔离演练仅可执行对照操作',
      )
    check(i.outcome ? x.op === '重开' : x.op !== '重开', '请检查关单状态')
    check(i.owner === r || x.op === '分派' || x.op === '重开', '仅处理人可执行')
    let text: string = x.op
    const note = 'note' in x ? clean(m, x.note) : ''
    check(note || ['分派', '脱敏', '验证'].includes(x.op), '请填写操作理由')
    const c = await catalog(ctx, m, t)
    switch (x.op) {
      case '修订归因':
        i.plan = cleanPlan(m, x.plan, i.plan)
        if (i.drill) i.drill.restart = i.drill.runs.length
        text += ' · ' + note + ' · ' + i.plan.cause
        break
      case '隔离风险':
        check(i.highRisk && !i.contained, '请检查风险范围')
        if (!i.drill) {
          const app = agents(m).find((a) => a.id === i.original.app)
          const library = m.knowledge.libraries.find((l) => l.id === i.original.library)
          check(
            i.original.app ? app && access(app, r) >= 3 : library && libraryLevel(library, r) >= 5,
            '请分派给有权限制回答的维护者',
          )
        }
        i.contained = true
        if (i.drill) i.drill.contained = true
        text +=
          ' · ' +
          (i.drill ? '隔离演练输出，禁用错误来源' : '已限制原应用中受影响研究的对外交付') +
          ' · ' +
          note
        break
      case '对照执行':
      case '相关回归': {
        const d = i.drill
        check(
          d && batch && same(current, i.original) && current.revision === i.original.revision,
          '原记录不再可比',
        )
        const { source } = await drillSource(m, t, i.creator, batch.task, i.source.ref, d.sample)
        if (x.op === '相关回归') {
          checkRelated(d, source)
          const last = latestTrial(d)!
          text += ' · ' + last.id + ' · 新增高风险 ' + last.regression!.risks.length + ' · ' + note
        } else {
          const run = recordTrial(d, source, x.input, note)
          d.runs.push(run)
          if (run.action === '重建对照') d.baseline = run.id
          text =
            run.action +
            ' · ' +
            run.standard +
            ' · ' +
            changeLabel(run.changes) +
            ' · ' +
            run.status +
            ' · ' +
            run.id +
            ' · ' +
            note
        }
        break
      }
      case '分派':
        check(choices.includes(x.owner), '处理人无权查看原记录')
        check(!i.tests && !i.retest, '验证期间请由原处理人完成复测')
        if (x.responsibility !== undefined) {
          check(responsibilities.includes(x.responsibility), '请选择有效的责任环节')
          i.responsibility = x.responsibility
          text += ' · ' + x.responsibility
        }
        i.owner = x.owner
        text += ' · ' + roles[x.owner]
        break
      case '脱敏': {
        check(!batch && !info.simulation && !i.reviewed)
        const question = clean(m, x.question),
          expected = clean(m, x.expected)
        check(
          !question.includes(info.question.trim()) && !expected.includes(info.question.trim()),
          '请先改写原问题并脱敏',
        )
        const allowed = docs.map((d) => d.key)
        i.draft = parseCases(
          [{ id: 'I-' + i.id, question, expected, evidence: x.evidence }],
          allowed,
        )[0]
        text += ' · 待复核，尚未入集'
        break
      }
      case '复核': {
        check(
          i.draft && !i.reviewed && options.some((o) => o.id === x.baseline),
          '请选择同版本已完成的基线任务',
        )
        const { task } = await snapshot(m, t, r, x.baseline)
        check(!task.source && !task.issueId && same(task.target, i.original), '请选择独立基线任务')
        check(
          i.draft.evidence || !task.rules.some((x) => x === '引用' || x === '检索'),
          '基线包含检索或引用，请先补充证据',
        )
        clean(m, i.draft.question)
        clean(m, i.draft.expected)
        i.baseline = baseline(task, r)
        const set = makeSet('复核入集 · ' + id.slice(0, 8), i.original, [i.draft])
        i.reviewed = datasetKey(set)
        c.datasets.unshift(set)
        await t('meta').put(c, key(ctx))
        text += '入集 · ' + i.reviewed + ' · ' + note
        break
      }
      case '变更': {
        check(!i.highRisk || i.contained, '请先核对止损范围')
        const v = i.original
        let from = edition(v),
          to = edition(current)
        if (info.simulation) {
          check(x.kind === '模拟注入' && info.restored, '模拟注入仅可关联已恢复的原记录')
          from = '注入 · ' + i.source.ref
          to = '恢复 · ' + info.restored
        } else if (x.kind === '标注争议') {
          check(info.annotation && batch, '没有已核验的补充标注')
          from = batch.task.policy
          to = info.annotation
        } else {
          check(i.baseline, '请先完成脱敏复核')
          check(
            x.kind === '策略修订'
              ? current.version > v.version
              : x.kind === '知识修订' && current.revision > v.revision,
            '尚未检测到对应的新发布版本',
          )
        }
        if (info.exercise) {
          check(same(current, i.original), '资料或应用版本已变化，请重新建立演练')
          from = 'B01 / E1 · 初稿第 12 页'
          to = 'B01 / E1 · 正式版第 3 页'
        }
        delete i.retest
        i.fix = { kind: x.kind, target: current, from, to, note }
        delete i.tests
        i.decisions = {}
        text += ' · ' + x.kind + ' · ' + from + ' → ' + to + ' · ' + note
        break
      }
      case '验证':
        if (info.exercise) {
          check(
            batch && info.restored && i.fix?.kind === '模拟注入' && same(current, i.original),
            '请关联原配置和正确引用',
          )
          check(!retest || ['已完成', '已取消'].includes(retest.state), '请先完成上次复测')
          const q = batch.dataset.rows.find((q) => q.id === 'B01')
          check(q?.trial)
          const set = makeSet('同题复测 · B01 · ' + i.id.slice(0, 8), i.original, [q])
          c.datasets.unshift(set)
          const task: Run = {
            id: crypto.randomUUID(),
            name: set.name,
            dataset: datasetKey(set),
            target: i.original,
            policy: batch.task.policy,
            mode: i.original.app ? '重新执行' : '知识调试',
            rules: batch.task.rules,
            version: set.version,
            issueId: i.id,
            remote: false,
            caseIds: ['B01'],
            revision: 1,
            state: '运行中',
            started: Date.now(),
            rows: [{ id: 'B01', status: '待运行', attempts: [] }],
          }
          i.retest = { run: task.id, by: r }
          await save(ctx, t, c, task)
          text += ' · B01 原题原配置 · ' + task.id
          break
        }
        await createTests(m, t, ctx, i, c)
        text += ' · 同题 ' + i.tests!.single + ' · 全量 ' + i.tests!.full
        break
      case '处置': {
        const item = results?.lost.find((v) => v.attempt === x.attempt)
        check(item && !item.decision, '请选择未处置的新增退化')
        i.decisions[x.attempt] = note
        text += ' · ' + item.id + ' · ' + item.attempt + ' · ' + note
        break
      }
      case '关闭': {
        check(!i.highRisk || i.contained, '请先隔离高风险策略')
        if (i.drill) {
          const reason = blocker(i.drill)
          check(!reason, reason)
          i.drill.accepted = latestTrial(i.drill)!.id
          i.outcome = i.drill.gap ? '仅补采已验收' : '演练已验收'
          text += ' · ' + i.outcome + ' · ' + i.drill.accepted + ' · ' + note
          break
        }
        const f = i.fix
        check(f, '请先关联变更')
        if (f.kind === '模拟注入') {
          if (info.exercise) {
            check(
              same(current, i.original) && info.restored && retest?.passed && i.retest?.by === r,
              '需按原配置复测通过且三条引用全部匹配',
            )
            const task: Run = await read(m, t, r, 'run/' + i.retest.run)
            task.sealed = true
            task.revision++
            await save(ctx, t, c, task)
          } else check(info.restored && f.to === '恢复 · ' + info.restored)
          i.outcome = '模拟恢复'
        } else if (f.kind === '标注争议') {
          check(info.annotation === f.to)
          i.outcome = '重新标注'
        } else {
          check(
            same(current, f.target) && current.revision === f.target.revision,
            '修复版本已变化，需重新验证',
          )
          check(results && !results.reason, results?.reason || '请先完成复测与回归')
          // Seal both results in the approval transaction. Later retries require fresh runs.
          for (const runId of [i.tests!.single, i.tests!.full]) {
            const run: Run = await read(m, t, r, 'run/' + runId)
            run.sealed = true
            run.revision++
            await save(ctx, t, c, run)
          }
          i.outcome = f.kind === '知识修订' ? '知识修订已验证' : '策略修订已验证'
        }
        text += ' · ' + i.outcome + ' · ' + note
        break
      }
      case '重开':
        if (i.drill) {
          i.drill.restart = i.drill.runs.length
          delete i.drill.accepted
          delete i.drill.contained
        }
        if (i.drill) delete i.contained
        delete i.outcome
        delete i.retest
        delete i.tests
        delete i.fix
        i.decisions = {}
        text += ' · ' + note
        break
      default:
        throw Error('无效操作')
    }
    log(i, r, text)
    if (x.op === '关闭' || x.op === '重开' || i.receipt) {
      i.receipt = crypto.randomUUID()
      await t('meta').put(
        { ...i.events.at(-1), token: i.receipt, outcome: i.outcome, revision: i.revision },
        receiptKey(m, i),
      )
    }
    syncPaperHold(m, i)
    await t('meta').put(all, index(m))
  })
