import { evaluationGate } from '../domain/evaluationAccess'
import { fromBatch, type Snapshot } from '../domain/evaluationReport'
import type { Batch } from './paperBench'
import { verifyRow } from '../domain/paperVerification'
import { experiments, experiment } from '../domain/paperFaults'
import { capture } from '../domain/supplement'
import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { isPages } from '../infra/paths'
import { validate, type Context } from './service'
import type { Meta, Role } from '../domain/model'
import { access, agents, bound, createAgent, defaults, type Turn } from '../domain/agents'
import { available, effective, itemLevel, libraryLevel } from '../domain/knowledge'
import { published } from '../domain/documents'
import { stale } from '../domain/advanced'
import { sensitiveHit } from '../domain/system'
import { ensurePaperAgent } from './agents'
import { answer } from './agentAnswers'
import { paperShelf } from './paperLinks'
import { askPreset, openPreset, presetId, presetName } from './researchPreset'
import { presetAgentId } from '../domain/paperSources'
import { checkTransfer, consult, accountDebug } from './paperQuestions'
import { planPaper, textOf } from '../domain/paperQA'
import { recorder, beginExecution, type Execution, type RecordStep } from '../domain/paperExecution'
import { bench, editionId, policy, trialInput, judge } from '../domain/paperBench'
import {
  accept,
  control,
  datasetKey,
  latest,
  modes,
  parseCases,
  refKey,
  scoreCase,
  range,
  readable,
  validateRules,
  type Action,
  type Attempt,
  type Case,
  type Dataset,
  type Output,
  type Review,
  type Run,
  type Settings,
  type Target,
} from '../domain/evaluations'
import { canViewTurn } from '../domain/citations'
import { auditClaim } from '../domain/paperAudit'
import type { Issue } from '../domain/issues'

type Table = ReadTable | WriteTable
export const key = (ctx: Pick<Context, 'epoch' | 'role'>, id = 'index') => [
  ctx.epoch,
  'evaluations',
  ctx.role,
  id,
]
type Entry = Pick<
  Run,
  | 'id'
  | 'state'
  | 'name'
  | 'version'
  | 'started'
  | 'mode'
  | 'target'
  | 'dataset'
  | 'revision'
  | 'remote'
  | 'issueId'
> & { total: number; done: number; caseIds?: string[] }
type Catalog = { datasets: Dataset[]; tasks: Entry[] }
export async function catalog(ctx: Context, m: Meta, t: Table): Promise<Catalog> {
  validate(m, ctx)
  return (await t('meta').get(key(ctx))) ?? { datasets: [], tasks: [] }
}
function documents(m: Meta, r: Role, library: string, owner = r) {
  const l = m.knowledge.libraries.find((l) => l.id === library)
  if (!l || l.state !== '使用中' || libraryLevel(l, r) < 2 || libraryLevel(l, owner) < 2) return []
  return l.items.flatMap((i) => {
    const v = published(i)
    if (
      !['file', 'qa'].includes(i.kind) ||
      !v?.publishedAt ||
      !effective(v) ||
      v.stage !== '处理完成' ||
      !available(l, i) ||
      stale(l, i) ||
      itemLevel(l, i, r) < 2 ||
      itemLevel(l, i, owner) < 2
    )
      return []
    return [{ key: i.id + '@' + v.n, name: v.title }]
  })
}
const { revision: presetRevision, editions } = openPreset()
const presetDocs = editions.map((e) => ({ key: e.id + '@' + e.n, name: e.name }))
export function targets(m: Meta, r: Role) {
  const gate = evaluationGate(m, r)
  const list: Target[] = []
  const libs = m.knowledge.libraries
    .filter((l) => gate.sources.some((t) => !t.app && t.library === l.id))
    .map((l) => ({
      id: l.id,
      name: l.name,
      revision: l.revision,
      docs: documents(m, r, l.id),
      research: !!l.research,
    }))
  for (const l of libs) {
    const scope = JSON.stringify([l.revision, l.docs.map((x) => x.key)])
    list.push({
      app: '',
      label: '知识库调试',
      version: 0,
      library: l.id,
      scope,
      kind: l.research ? '科研' : '制度',
      model: '本地规则',
      revision: l.revision,
    })
  }
  for (const a of agents(m)) {
    if (a.kind !== '对话' || access(a, r) < 2) continue
    const live = a.versions.at(-1)?.config
    if (!live?.rag) continue
    a.versions.forEach(({ config }, i) => {
      if (!config.rag) return
      for (const id of bound(config)) {
        if (!gate.sources.some((t) => t.app === a.id && t.library === id)) continue
        const preset = id === presetId && a.id === presetAgentId && a.preset === 'papers'
        const l = m.knowledge.libraries.find((l) => l.id === id)
        if (
          !preset &&
          (!l || l.state !== '使用中' || libraryLevel(l, r) < 2 || libraryLevel(l, a.owner) < 2)
        )
          continue
        const docs = preset ? [] : documents(m, r, id, a.owner)
        if (l && !libs.some((v) => v.id === id))
          libs.push({
            id,
            name: l.name,
            revision: l.revision,
            docs,
            research: !!l.research,
          })
        const revision = preset ? presetRevision : l!.revision
        list.push({
          app: a.id,
          version: i + 1,
          library: id,
          label: config.name + ' · a' + (i + 1),
          revision,
          scope: JSON.stringify([revision, docs.map((d) => d.key), a.owner]),
          kind: preset || l?.research ? '科研' : '制度',
          model: config.model,
        })
      }
    })
  }
  if (list.some((x) => x.library === presetId))
    libs.push({
      id: presetId,
      name: presetName + ' · 历史回放',
      revision: presetRevision,
      research: true,
      docs: presetDocs,
    })
  return { targets: list, libraries: libs }
}
// Revisions may advance during governance. History never grants access to a
// removed version, or to material no longer visible to either principal.
export function canReadSnapshot(x: Target, v: Target) {
  if (x.app !== v.app || x.library !== v.library || x.version !== v.version || x.kind !== v.kind)
    return false
  if (x.scope === v.scope) return true
  if (v.kind !== '科研' || v.library === presetId) return false
  try {
    const [, docs, owner] = JSON.parse(v.scope),
      [, current, now] = JSON.parse(x.scope)
    return (
      owner === now &&
      Array.isArray(docs) &&
      Array.isArray(current) &&
      docs.every((k) => current.includes(k))
    )
  } catch {
    return false
  }
}
function resolve(m: Meta, r: Role, v: Target, history = false) {
  const target = targets(m, r).targets.find(
    (x) =>
      x.app === v.app &&
      x.library === v.library &&
      x.version === v.version &&
      (history ? canReadSnapshot(x, v) : x.scope === v.scope) &&
      x.kind === v.kind,
  )
  if (!target) throw Error('应用、授权或资料版本已变化，无法继续访问原任务')
  return target
}
export function canReadStandard(m: Meta, r: Role, d: Dataset) {
  return d.rows.every(({ review }) => {
    if (!review) return true
    const app = agents(m).find((a) => a.id === review.app)
    const turn = app?.turns.find(
      (t) => t.answerId === review.answer && t.paper?.library === d.library,
    )
    if (!app || !turn || access(app, r) < 2 || !canViewTurn(m, r, turn, app)) return false
    const parent = turn.paper?.execution?.parent
    return (
      !parent ||
      app.turns.some(
        (t) => t.id === parent && t.thread === turn.thread && canViewTurn(m, r, t, app),
      )
    )
  })
}
export async function readRun(
  ctx: Context,
  m: Meta,
  t: Table,
  id: string,
  history = false,
): Promise<Run> {
  validate(m, ctx)
  const run: Run = await t('meta').get(key(ctx, 'run/' + id))
  if (!run) throw Error('未找到任务')
  resolve(m, ctx.role, run.target, history)
  if (
    run.policy === '人工标准 · 关键词与原文位置 v1' &&
    !canReadStandard(m, ctx.role, dataset(await catalog(ctx, m, t), run.dataset))
  )
    throw Error('原记录授权已变化')
  return run
}
export async function save(ctx: Context, t: WriteTable, c: Catalog, run: Run) {
  const { id, state, name, version, started, mode, target, dataset, revision, remote } = run
  const entry = {
    issueId: run.issueId,
    id,
    state,
    name,
    version,
    started,
    mode,
    target,
    dataset,
    revision,
    remote,
    caseIds: run.rows.map((r) => r.id),
    total: run.rows.length,
    done: run.rows.filter((v) => !['待运行', '运行中', '已取消'].includes(v.status)).length,
  }
  c.tasks = [entry, ...c.tasks.filter((x) => x.id !== id)]
  await t('meta').put(run, key(ctx, 'run/' + id))
  await t('meta').put(c, key(ctx))
  return run
}
export const workspace = (ctx: Context) =>
  transact('readonly', async (m, t) => {
    const c = await catalog(ctx, m, t)
    // The first explicit visit can offer the read-only sample to its maintainer.
    // No mutation persists in this readonly transaction.
    if (
      evaluationGate(m, ctx.role).preset === 'manage' &&
      !agents(m).some((a) => a.id === presetAgentId)
    )
      ensurePaperAgent(m, ctx.role)
    const view = targets(m, ctx.role)
    const datasets = c.datasets.filter(
      (d) =>
        canReadStandard(m, ctx.role, d) &&
        view.libraries.some((l) => l.id === d.library && readable(d, l.docs)),
    )
    const allowed = new Set(datasets.map(datasetKey))
    return {
      ...view,
      archives: (((await t('meta').get(key(ctx, 'archive'))) || []) as Archive[]).filter(
        (a) =>
          (a.target.library === presetId || a.access === m.knowledge.accessRevision) &&
          view.targets.some(
            (x) =>
              x.app === a.target.app &&
              x.library === a.target.library &&
              x.version === a.target.version &&
              x.kind === a.target.kind &&
              x.scope === a.target.scope,
          ),
      ),
      datasets,
      tasks: c.tasks.filter(
        (v) => allowed.has(v.dataset) && view.targets.some((x) => canReadSnapshot(x, v.target)),
      ),
    }
  })
export const getTask = (ctx: Context, id: string) =>
  transact('readonly', (m, t) => readRun(ctx, m, t, id, true))
export type ReviewInput = Pick<Review, 'app' | 'answer' | 'action' | 'condition' | 'forbid'> & {
  id: string
  expected: string
  claims: string[]
  approved: boolean
}
function reviewedCase(m: Meta, ctx: Context, library: string, v: ReviewInput): Case {
  const app = agents(m).find((a) => a.id === v.app)
  const t = app?.turns.find((x) => x.answerId === v.answer && x.state === '已完成')
  const a = t?.paper
  if (
    !app ||
    !t ||
    !a?.record ||
    a.library !== library ||
    a.record.standard ||
    !canViewTurn(m, ctx.role, t, app) ||
    !targets(m, ctx.role).targets.some(
      (x) => x.library === library && x.app === app.id && x.version === t.version,
    )
  )
    throw Error('原回答不可用或已有标准')
  if (
    !v.approved ||
    !['回答', '拒答', '澄清'].includes(v.action) ||
    !v.condition.trim() ||
    v.condition.length > 500 ||
    v.forbid.length > 500 ||
    !v.expected.trim() ||
    v.expected.length > 500 ||
    v.expected.split('|').some((x) => !x.trim()) ||
    !/^[A-Za-z0-9_-]{1,60}$/.test(v.id) ||
    bench.some((q) => q.id === v.id.toUpperCase())
  )
    throw Error('请使用独立题号，补齐必答内容和拒答条件并确认审核')
  const prior = app.turns.find(
    (x) => x.id === a.execution?.parent && x.thread === t.thread && x.paper?.library === library,
  )
  if (a.execution?.parent && (!prior || !canViewTurn(m, ctx.role, prior, app)))
    throw Error('上一轮已不可用')
  const anchors = a.facts
    .filter((f) => v.claims.includes(f.id))
    .map((f) => structuredClone(f.source))
  if (anchors.length !== v.claims.length || (v.action === '回答') !== !!anchors.length)
    throw Error('请核实证据，拒答与澄清题不得指定引用')
  const review: Review = {
    app: app.id,
    answer: v.answer,
    work: t.paperWork,
    prior: prior?.question,
    previous: prior?.paper?.scope,
    action: v.action,
    guards: [
      ...new Set(
        [t, prior].flatMap((turn) =>
          turn
            ? [...turn.sources.map(refKey), ...(turn.paper?.decision?.guards ?? []).map(refKey)]
            : [],
        ),
      ),
    ],
    anchors,
    condition: v.condition.trim(),
    forbid: v.forbid.trim(),
    by: ctx.role,
    at: Date.now(),
  }
  return {
    id: v.id,
    question: t.question,
    expected: v.expected.trim(),
    evidence: anchors[0] ? refKey(anchors[0]) : '',
    review,
  }
}
type Publication = {
  review?: ReviewInput
  name: string
  library: string
  rows: unknown
  previous?: string
  pack?: '20' | '50' | '70'
}
export function publishSet(ctx: Context, input: Publication) {
  return transact('readwrite', async (m, t) => {
    const c = await catalog(ctx, m, t)
    if (input.library === presetId && input.pack) ensurePaperAgent(m, ctx.role)
    const l = targets(m, ctx.role).libraries.find((l) => l.id === input.library)
    if (!l) throw Error('请选择有权限的知识库')
    const name = input.name.trim()
    if (!name || name.length > 80) throw Error('请填写 1 至 80 字的题集名称')
    const prev = c.datasets.find((d) => datasetKey(d) === input.previous)
    if (
      input.previous &&
      (!prev ||
        prev.library !== l.id ||
        c.datasets.some((d) => d.id === prev.id && d.version > prev.version))
    )
      throw Error('题集已更新，请打开最新版本')
    if (c.datasets.some((d) => d.name === name && d.id !== prev?.id))
      throw Error('已有同名题集，请修改名称或编辑已有版本')
    let rows: Case[]
    if (input.review) {
      if (!l.research || l.id === presetId || input.pack) throw Error('仅支持本库原答审核')
      rows = [reviewedCase(m, ctx, l.id, input.review)]
    } else if (input.pack) {
      if (!l.research || !['20', '50', '70'].includes(input.pack))
        throw Error('科研题包需要选择科研库')
      rows = bench
        .filter((v) => input.pack === '70' || !!v.original === (input.pack === '20'))
        .map((trial) => ({
          id: trial.id,
          question: trial.question,
          expected: '',
          evidence: '',
          trial,
        }))
    } else {
      if (l.research) throw Error('请选择普通知识库')
      rows = parseCases(
        input.rows,
        l.docs.map((v) => v.key),
      )
    }
    if (!readable({ rows }, l.docs) || (prev && !!prev.rows[0]?.review !== !!input.review))
      throw Error('原证据或题集类型已变化')
    const d: Dataset = {
      name,
      id: prev?.id ?? crypto.randomUUID(),
      version: (prev?.version ?? 0) + 1,
      library: l.id,
      rows,
      kind: l.research ? '科研' : '制度',
      published: Date.now(),
    }
    c.datasets.unshift(d)
    await t('meta').put(c, key(ctx))
    return d
  })
}
export function dataset(c: Catalog, k: string) {
  const d = c.datasets.find((x) => datasetKey(x) === k)
  if (!d) throw Error('题集版本不存在')
  return d
}
export function startTask(ctx: Context, s: Settings, request: string, approved = false) {
  return transact('readwrite', async (m, t) => {
    const c = await catalog(ctx, m, t)
    if (!request || c.tasks.some((v) => v.id === request)) throw Error('任务已创建，请刷新')
    const d = dataset(c, s.dataset),
      target = resolve(m, ctx.role, s.target)
    if (d.library !== target.library || target.kind !== d.kind || !modes.includes(s.mode))
      throw Error('题集与目标资料不匹配')
    if (d.kind === '制度')
      parseCases(
        d.rows,
        documents(m, ctx.role, d.library, agents(m).find((a) => a.id === target.app)?.owner).map(
          (x) => x.key,
        ),
      )
    if (!canReadStandard(m, ctx.role, d)) throw Error('原记录授权已变化')
    const rows = range(d, s.caseIds)
    if (
      d.kind === '科研' &&
      rows.some((q) => q.review) &&
      !readable(
        { ...d, rows },
        documents(m, ctx.role, d.library, agents(m).find((a) => a.id === target.app)?.owner),
      )
    )
      throw Error('原证据不可用，请重新审核')
    validateRules({ ...d, rows }, s.rules)
    const reuse = s.mode === '回放评分' || s.mode === '模拟注入'
    let sourceAttempts: Run['sourceAttempts']
    if (reuse) {
      const old = await readRun(ctx, m, t, s.source || '')
      if (
        !['已完成', '待评审'].includes(old.state) ||
        old.dataset !== s.dataset ||
        JSON.stringify(target) !== JSON.stringify(old.target) ||
        old.mode === '模拟注入'
      )
        throw Error('请选择同版本、同目标的已结束任务')
      sourceAttempts = rows.map((q) => {
        const prior = old.rows.find((r) => r.id === q.id)
        if (!prior) throw Error('所选题号超出原任务范围')
        return latest(prior)?.id
      })
      if (
        s.mode === '模拟注入' &&
        (!rows.some((q) => q.id === s.inject) ||
          !old.rows.some((r) => r.id === s.inject && latest(r)?.output?.sources.length))
      )
        throw Error('请选择有引用的题目')
    } else if ((s.mode === '知识调试') !== !target.app) throw Error('请选择相符的执行目标')
    if (s.remote && (reuse || isPages || d.kind !== '科研' || !approved))
      throw Error('当前模式不可调用模型或费用未确认')
    if (s.mode === '模拟注入' && !s.rules.includes('引用'))
      throw Error('模拟移除引用时请启用引用评分')
    const run: Run = {
      sourceAttempts,
      id: request,
      mode: s.mode,
      source: reuse ? s.source : undefined,
      inject: s.mode === '模拟注入' ? s.inject : undefined,
      remote: !!s.remote,
      rules: [...s.rules],
      dataset: s.dataset,
      target,
      name: d.name,
      version: d.version,
      policy: d.rows[0]?.review
        ? '人工标准 · 关键词与原文位置 v1'
        : d.kind === '科研'
          ? policy
          : '制度关键词与版本匹配 v1',
      revision: 1,
      started: Date.now(),
      state: '运行中',
      caseIds: rows.map((r) => r.id),
      rows: rows.map((q) => ({ id: q.id, attempts: [], status: '待运行' })),
    }
    return save(ctx, t, c, run)
  })
}
export const updateTask = (ctx: Context, id: string, rev: number, x: Action) =>
  transact('readwrite', async (m, t) => {
    const c = await catalog(ctx, m, t),
      run = await readRun(ctx, m, t, id)
    control(run, rev, x, ctx.role)
    return save(ctx, t, c, run)
  })

// Claim one row atomically. A second tab cannot dispatch the same attempt.
async function claim(ctx: Context, id: string, rev: number) {
  return transact('readwrite', async (m, t) => {
    const c = await catalog(ctx, m, t),
      run = await readRun(ctx, m, t, id)
    const row = run.rows.find((r) => r.status === '待运行')
    if (
      !row ||
      run.state !== '运行中' ||
      run.revision !== rev ||
      run.rows.some((r) => r.status === '运行中')
    )
      throw Error('任务已被处理，请刷新')
    const token = crypto.randomUUID()
    row.status = '运行中'
    row.attempts.push({ id: token, started: Date.now(), checks: {} })
    run.revision++
    await save(ctx, t, c, run)
    return { token, index: run.rows.indexOf(row), active: run }
  })
}
async function prepare(ctx: Context, id: string, index: number, token: string, record: RecordStep) {
  return transact('readonly', async (m, t) => {
    const run = await readRun(ctx, m, t, id)
    const row = run.rows[index]
    if (row.status !== '运行中' || latest(row)?.id !== token) throw Error('任务已变更')
    const qcase = dataset(await catalog(ctx, m, t), run.dataset).rows.find((q) => q.id === row.id)
    if (!qcase) throw Error('题集版本缺少当前题号')
    const { rules, inject, target } = run
    const base = { qcase, rules, origin: target.app ? ('评测' as const) : ('调试' as const) }
    if (run.source) {
      const old = await readRun(ctx, m, t, run.source)
      const out = old.rows
        .find((r) => r.id === row.id)
        ?.attempts.find((a) => a.id === run.sourceAttempts?.[index])?.output
      if (!out) throw Error('原任务本题没有可回放的回答')
      if (inject === row.id) out.sources = []
      record(
        '回放原答',
        row.id + ' · ' + old.id,
        inject === row.id ? '仅移除本题副本引用' : '沿用冻结回答与引用',
      )
      return { ...base, out }
    }
    const { app, library, version, revision } = target
    const a = agents(m).find((a) => a.id === app)
    const owner = a?.owner ?? ctx.role
    if (sensitiveHit(m, qcase.question)?.input) throw Error('题目包含受限内容')
    if (target.kind === '科研') {
      const preset = library === presetId
      const name = preset ? presetName : m.knowledge.libraries.find((l) => l.id === library)!.name
      const s = preset ? openPreset() : await paperShelf(m, t, ctx.role, library, owner)
      if (!preset && qcase.trial) {
        restrictTrial(s)
      }
      record(
        '可用范围',
        name + ' r' + revision,
        s.editions.map((e) => e.name + ' · v' + e.n).join(' / ') || '当前无已发布的论文',
      )
      const { q, shelf } = qcase.trial
        ? trialInput(s, name, library, qcase.trial, run.remote)
        : {
            shelf: s,
            q: {
              question: qcase.question,
              library,
              remote: run.remote,
              previous: qcase.review?.previous,
              work: qcase.review?.work,
            },
          }
      record(
        '题目上下文',
        row.id,
        (q.previous?.endpoint || '本轮问题') +
          ' · ' +
          (qcase.trial?.remove.length ? '屏蔽 ' + qcase.trial.remove.join('、') : '无额外屏蔽'),
      )
      const plan = preset ? askPreset(shelf, q, record) : planPaper(shelf, name, q, record)
      checkTransfer(m, q, plan)
      return { ...base, q, shelf, plan, preset }
    }
    record('可用范围', row.id, target.label + ' · r' + revision)
    const config = {
      ...(a?.versions[version - 1]?.config ?? defaults('知识调试')),
      libraries: [library],
      space: false,
    }
    const started = Date.now()
    const turn: Turn = {
      id: token,
      user: ctx.role,
      thread: id,
      question: qcase.question,
      time: started,
      attempt: row.attempts.length,
      channel: a ? '站内' : '调试',
      version,
      appName: config.name,
      debug: a ? undefined : config,
      due: 0,
      fault: '',
      state: '等待中',
      answer: '',
      sources: [],
      context: [],
      candidates: [],
    }
    const isolated = { ...(a ?? createAgent(id, '对话', owner, config)), turns: [turn] }
    const text = await answer(m, t, isolated, turn, config, turn)
    record('检索', qcase.question, turn.candidates.map(refKey).join('、') || '未命中')
    const allowed = documents(m, ctx.role, library, owner).map((d) => d.key)
    if (
      [...turn.sources, ...turn.candidates, ...turn.context].some(
        (s) => s.summary || s.library !== library || !allowed.includes(refKey(s)),
      )
    )
      throw Error('证据无权访问或已失效')
    const retrieved = turn.candidates.map(refKey)
    record(
      '引用绑定',
      retrieved.join('、') || '无候选',
      turn.sources.map(refKey).join('、') || '无引用',
    )
    const trace: Execution = {
      id: token,
      origin: a ? '评测' : '调试',
      started,
      elapsed: Date.now() - started,
      revision,
      state: '完成',
      answerId: crypto.randomUUID(),
      nodes: [
        { name: '检索', state: '完成', detail: retrieved.join('、') || '未命中' },
        { name: '引用', state: '完成', detail: turn.sources.map(refKey).join('、') || '无引用' },
      ],
    }
    const out: Output = { text, retrieved, sources: turn.sources, trace }
    return { ...base, out }
  })
}
export async function stepTask(
  ctx: Context,
  id: string,
  revision: number,
  signal?: AbortSignal,
  onClaim?: (active: Run) => void,
) {
  signal?.throwIfAborted()
  const { token, index, active } = await claim(ctx, id, revision)
  onClaim?.(active)
  const execution: Execution = {
    id: token,
    origin: active.target.app ? '评测' : '调试',
    started: Date.now(),
    elapsed: 0,
    revision: active.target.revision,
    state: '完成',
    nodes: [],
  }
  const record = recorder(execution)
  const code = active.rows[index].id
  let result: Pick<Attempt, 'output' | 'checks' | 'error' | 'failure'>
  try {
    const p = await prepare(ctx, id, index, token, record)
    signal?.throwIfAborted()
    let output: Output
    if ('out' in p) {
      output = p.out
      if (active.source) {
        execution.parent = output.trace?.id
        output.checksTrace = execution
      } else {
        execution.answerId = output.trace.answerId
        output.trace = execution
      }
    } else {
      const meta = beginExecution(p.plan, p.origin)
      execution.evidence = meta.evidence
      execution.policy = meta.policy
      const response = await consult(p.plan, p.q, signal, fetch, execution)
      const bound = recorder(execution)
      const bindings = response.facts.map((f) => {
        const row = p.shelf.editions.find((e) => e.id === f.source.item)?.anchors[f.source.index]
        return {
          id: f.id,
          line: [row?.locator || row?.section, '行起点 ' + row?.start].filter(Boolean).join(' · '),
          error: auditClaim(p.shelf, response, f).error,
        }
      })
      const errors = bindings.filter((b) => b.error)
      bound(
        '引用绑定',
        response.facts.map((f) => f.id).join('、') || '无引用',
        errors.length
          ? errors.map((b) => b.id + ' ' + b.error).join('、')
          : bindings.map((b) => b.id + ' ' + b.line).join(' / ') || '无引用待核验',
        errors.length ? '失败' : bindings.length ? '完成' : '跳过',
      )
      if (p.qcase.review && errors.length) throw Error('引用与原文不一致')
      const paper = p.qcase.trial
        ? capture(
            p.shelf,
            p.q,
            verifyRow(
              p.shelf,
              p.qcase.trial,
              judge(p.shelf, p.qcase.trial, response, p.preset ? 'public' : 'library'),
            ),
          )
        : undefined
      if (paper) paper.bindings = bindings
      output = {
        text: textOf(response),
        sources: response.facts.map((f) => f.source),
        retrieved: p.plan.facts.map((f) => refKey(f.source)),
        trace: execution,
        paper,
      }
    }
    const grade = recorder(execution)
    const checks = scoreCase(p.qcase, output, p.rules)
    const failed = Object.values(checks).includes(false)
    grade(
      '评分',
      code + ' · ' + active.policy + ' · ' + p.rules.join('、'),
      [
        ...Object.entries(checks).map(([k, v]) => k + (v ? '通过' : '未通过')),
        ...(failed ? (output.paper?.issues ?? []) : []),
      ].join(' / ') || '等待人工评审',
      failed ? '失败' : '完成',
    )
    execution.elapsed = Date.now() - execution.started
    result = { output, checks }
  } catch (e) {
    execution.state = '失败'
    execution.error ||= (e as Error).message || '执行失败'
    if (!execution.nodes.some((n) => n.state === '失败'))
      record(
        execution.nodes.length ? '执行中断' : '可用范围',
        code + ' · ' + active.target.label,
        execution.error,
        '失败',
      )
    execution.elapsed = Date.now() - execution.started
    result = {
      checks: {},
      error: execution?.error || (e as Error).message || '执行失败',
      failure: execution,
    }
  }
  return transact('readwrite', async (m, t) => {
    const c = await catalog(ctx, m, t),
      run = await readRun(ctx, m, t, id)
    accept(run, run.rows[index], token, result)
    if (execution?.request) accountDebug(m, ctx.role, run.target.library, execution)
    return save(ctx, t, c, run)
  })
}
export type Book = Awaited<ReturnType<typeof workspace>>

// Access to saved reports is checked again for navigation, comparisons and exports.
type Archive = { id: string; name: string; started: number; target: Target; access?: number }
function batchTarget(m: Meta, r: Role, library: string) {
  const v = targets(m, r).targets.find(
    (t) => t.library === library && (library === presetId ? t.app === presetAgentId : !t.app),
  )
  if (!v) throw Error('评测资料不可访问')
  return v
}
export const verifyEvaluationAccess = (ctx: Context, library: string, app = '') =>
  transact('readonly', async (m) => {
    validate(m, ctx)
    const gate = evaluationGate(m, ctx.role)
    if (
      !gate.sources.some((t) => t.app === app && t.library === library) ||
      (library !== presetId && !gate.sources.some((t) => !t.app && t.library === library))
    )
      throw Error('评测权限已变化，无法继续操作')
  })
export const archiveBatches = (ctx: Context, batches: Batch[]) =>
  transact('readwrite', async (m, t) => {
    validate(m, ctx)
    const saved: Archive[] = (await t('meta').get(key(ctx, 'archive'))) || []
    for (const b of batches) {
      if (b.library === presetId) ensurePaperAgent(m, ctx.role)
      const target = batchTarget(m, ctx.role, b.library)
      if (
        b.owner !== ctx.role ||
        target.revision !== b.revision ||
        b.rows.length !== b.ids.length ||
        b.policy !== policy ||
        (b.library !== presetId &&
          (b.access !== m.knowledge.accessRevision ||
            !m.paperBatches?.some((x) => x.id === b.id && JSON.stringify(x) === JSON.stringify(b))))
      )
        throw Error('记录不可用或评测尚未完成')
      if (saved.some((v) => v.id === b.id)) continue
      const report = fromBatch(b, target.scope)
      saved.unshift({
        id: b.id,
        name: report.task.name,
        started: b.started,
        target,
        access: b.library === presetId ? undefined : b.access,
      })
      await t('meta').put(report, key(ctx, 'archive/' + b.id))
    }
    await t('meta').put(saved, key(ctx, 'archive'))
  })
export const readReport = (ctx: Context, id: string, other = '') =>
  transact('readonly', async (m, t) => {
    const c = await catalog(ctx, m, t)
    const saved: Archive[] = (await t('meta').get(key(ctx, 'archive'))) || []
    const choices = [
      ...c.tasks.filter((t) => canReadStandard(m, ctx.role, dataset(c, t.dataset))),
      ...saved.filter(
        (v) => v.target.library === presetId || v.access === m.knowledge.accessRevision,
      ),
    ]
      .filter((v) => {
        try {
          resolve(m, ctx.role, v.target, !saved.some((a) => a.id === v.id))
          return true
        } catch {
          return false
        }
      })
      .map(({ id, name, started, target }) => ({ id, name, started, target }))
      .sort((a, b) => b.started - a.started)
    async function read(k: string): Promise<Snapshot> {
      if (!choices.some((v) => v.id === k))
        throw Error('记录不可用，请核对当前身份、资料版本和浏览器')
      const archived = saved.find((v) => v.id === k)
      if (archived) {
        const snapshot: Snapshot | undefined = await t('meta').get(key(ctx, 'archive/' + k))
        if (
          !snapshot?.legacy ||
          snapshot.task.id !== k ||
          snapshot.task.target.library !== archived.target.library ||
          snapshot.task.target.scope !== archived.target.scope
        )
          throw Error('原归档资料已不可用')
        return snapshot
      }
      const task = await readRun(ctx, m, t, k, true)
      return { task, dataset: dataset(c, task.dataset) }
    }
    const issues: Issue[] = ['a', 'editor'].includes(ctx.role)
      ? ((await t('meta').get([m.epoch, 'evaluationIssues'])) ?? [])
      : []
    const current = await read(id)
    const previous = other && id !== other ? await read(other) : undefined
    for (const snap of [current, previous]) {
      if (!snap) continue
      snap.tracking = snap.task.rows.map((row) => {
        // Link the same-scope retest back to its issue, including after a reopen.
        // An unrelated row in a full regression must keep its own status.
        const related =
          snap.task.issueId &&
          issues.find(
            (i) =>
              i.id === snap.task.issueId &&
              [i.owner, i.creator].includes(ctx.role) &&
              i.source.kind === '评测' &&
              i.source.row === row.id &&
              i.original.app === snap.task.target.app &&
              i.original.library === snap.task.target.library &&
              i.original.version === snap.task.target.version &&
              i.original.scope === snap.task.target.scope,
          )
        const issue =
          related ||
          issues.find(
            (i) =>
              i.creator === ctx.role &&
              i.source.kind === '评测' &&
              i.source.run === snap.task.id &&
              i.source.row === row.id &&
              i.source.ref === latest(row)?.id,
          )
        return {
          id: row.id,
          related: related ? related.id : undefined,
          state: !issue ? '未登记' : issue.outcome ? '已关闭' : issue.fix ? '处理中' : '待处理',
        }
      })
    }
    return {
      current,
      previous,
      target: choices.find((c) => c.id === id)!.target,
      choices: choices.filter((c) => c.id !== id),
    }
  })

function restrictTrial(s: ReturnType<typeof openPreset>) {
  s.editions = s.editions.filter((e) => !!editionId(e))
  if (!s.editions.length)
    throw Error('当前库没有匹配的科研原件，请发布对应论文后新建任务。未借用其他库。')
  const allowed = new Set(s.editions.map((e) => e.id))
  s.history = s.history.filter((h) => h.ids.every((id) => allowed.has(id)))
  s.findings = s.findings.filter((f) => f.papers.every((e) => allowed.has(e.id)))
}
// No task creation, model request or conversation write. Re-read permissions for each run.
export async function runExperiment(ctx: Context, id: string, code: string, restore = false) {
  const x = experiments.find((v) => v.code === code)
  if (!x) throw Error('无效的故障编号')
  const { target } = await readReport(ctx, id)
  if (target.kind !== '科研') throw Error('仅支持科研论文任务')
  return transact('readonly', async (m, t) => {
    validate(m, ctx)
    const { library, app } = resolve(m, ctx.role, target)
    const owner = agents(m).find((a) => a.id === app)?.owner ?? ctx.role
    const preset = library === presetId
    const name = preset ? presetName : m.knowledge.libraries.find((l) => l.id === library)!.name
    const shelf = preset ? openPreset() : await paperShelf(m, t, ctx.role, library, owner)
    restrictTrial(shelf)
    return experiment(
      shelf,
      x,
      (qid) => {
        const trial = bench.find((c) => c.id === qid)!
        if (sensitiveHit(m, trial.question)?.input) throw Error('题目包含受限内容')
        const { q, shelf: copy } = trialInput(shelf, name, library, trial, false)
        const plan = preset ? askPreset(copy, q) : planPaper(copy, name, q)
        checkTransfer(m, q, plan)
        return plan
      },
      restore,
    )
  })
}

// The exercise records one failed copy. The source run and answer are never edited.
export const createCitationExercise = (ctx: Context, id: string, ref: string) =>
  transact('readwrite', async (m, t) => {
    const base = await readRun(ctx, m, t, id)
    const c = await catalog(ctx, m, t)
    const question = dataset(c, base.dataset).rows.find((q) => q.id === 'B01')
    const row = base.rows.find((r) => r.id === 'B01')
    const prior = row && latest(row)
    const trial = question?.trial
    if (
      !['a', 'editor'].includes(ctx.role) ||
      !trial ||
      base.state !== '已完成' ||
      base.source ||
      base.remote ||
      base.issueId ||
      base.policy !== policy ||
      !base.rules.includes('引用') ||
      base.rules.includes('人工评审') ||
      row?.status !== '通过' ||
      prior?.id !== ref ||
      !prior.output?.paper?.answer
    )
      throw Error('请选择已完成本地核验且引用通过的 B01 原题')
    const out = structuredClone(prior.output)
    const answer = out.paper!.answer!
    const { library, app } = base.target
    const owner = agents(m).find((a) => a.id === app)?.owner ?? ctx.role
    const shelf =
      library === presetId ? openPreset() : await paperShelf(m, t, ctx.role, library, owner)
    restrictTrial(shelf)
    const grade = () =>
      verifyRow(
        shelf,
        trial,
        judge(shelf, trial, answer, library === presetId ? 'public' : 'library'),
      )
    const before = grade()
    const check = before.verification!.checks
    const from = check.findIndex((x) => x.key === 'pub_p' && x.id === 'E1')
    const donor = check.findIndex((x) => x.key === 'pre_p')
    if (!before.pass || before.links !== 3 || before.correct !== 3 || from < 0 || donor < 0)
      throw Error('B01 的原始三条证据不完整或已失效')
    answer.facts[from].source = structuredClone(answer.facts[donor].source)
    out.sources = answer.facts.map((f) => f.source)
    const paper = grade()
    if (
      paper.verification!.checks[from].error !== '跨稿件错引' ||
      paper.verification!.checks.filter((x) => !x.error).length !== 2
    )
      throw Error('未能独立复现 E1 错引')
    paper.priorScope = out.paper!.priorScope
    paper.bindings = answer.facts.map((f, j) => ({
      id: f.id,
      line: '行起点 ' + f.source.anchorStart,
      error: paper.verification!.checks[j].error || '',
    }))
    out.paper = paper
    const started = Date.now(),
      token = crypto.randomUUID()
    out.checksTrace = {
      id: token,
      origin: '评测',
      parent: out.trace.id,
      started,
      revision: base.target.revision,
      state: '完成',
      elapsed: 0,
      nodes: [
        { name: '模拟注入', state: '完成', detail: '保留回答，仅将 E1 从正式版换为初稿' },
        { name: '引用绑定', state: '失败', detail: 'E1 跨稿件错引 · 匹配 2/3' },
      ],
    }
    const checks = scoreCase(question, out, base.rules)
    // This fault is introduced after retrieval. Preserve the frozen retrieval verdict.
    if (prior.checks.检索 !== undefined) checks.检索 = prior.checks.检索
    if (checks.引用 !== false) throw Error('未检出跨稿件错引')
    const task: Run = {
      id: crypto.randomUUID(),
      mode: '模拟注入',
      exercise: 'B01-E1',
      inject: 'B01',
      source: id,
      sourceAttempts: [ref],
      caseIds: ['B01'],
      target: base.target,
      dataset: base.dataset,
      name: 'B01 · E1 跨版错引演练',
      version: base.version,
      policy: base.policy,
      remote: false,
      rules: base.rules,
      started,
      revision: 1,
      state: '已完成',
      sealed: true,
      rows: [
        {
          id: 'B01',
          status: '未通过',
          attempts: [{ id: token, started, ended: Date.now(), output: out, checks }],
        },
      ],
    }
    return save(ctx, t, c, task)
  })
