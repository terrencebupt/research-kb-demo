import { fromBatch, type Snapshot } from '../domain/evaluationReport'
import type { Batch } from './paperBench'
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
import { beginExecution, type Execution } from '../domain/paperExecution'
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
  validateRules,
  type Action,
  type Attempt,
  type Case,
  type Dataset,
  type Output,
  type Run,
  type Settings,
  type Target,
} from '../domain/evaluations'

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
> & { total: number; done: number }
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
  const list: Target[] = []
  const libs = m.knowledge.libraries
    .filter((l) => l.state === '使用中' && libraryLevel(l, r) >= 5)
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
        if (!bound(live).includes(id)) continue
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
            docs: documents(m, r, id),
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
      name: presetName,
      revision: presetRevision,
      research: true,
      docs: presetDocs,
    })
  return { targets: list, libraries: libs }
}
function resolve(m: Meta, r: Role, v: Target) {
  const target = targets(m, r).targets.find(
    (x) =>
      x.app === v.app &&
      x.library === v.library &&
      x.version === v.version &&
      x.scope === v.scope &&
      x.kind === v.kind,
  )
  if (!target) throw Error('应用、授权或资料版本已变化，无法继续访问原任务')
  return target
}
async function readRun(ctx: Context, m: Meta, t: Table, id: string): Promise<Run> {
  validate(m, ctx)
  const run: Run = await t('meta').get(key(ctx, 'run/' + id))
  if (!run) throw Error('未找到任务')
  resolve(m, ctx.role, run.target)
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
    const view = targets(m, ctx.role)
    return {
      ...view,
      datasets: c.datasets.filter((d) =>
        view.libraries.some(
          (l) =>
            l.id === d.library &&
            d.rows.every((q) => !q.evidence || l.docs.some((i) => i.key === q.evidence)),
        ),
      ),
      tasks: c.tasks.filter((v) =>
        view.targets.some(
          (x) =>
            x.app === v.target.app &&
            x.library === v.target.library &&
            x.version === v.target.version &&
            x.kind === v.target.kind &&
            x.scope === v.target.scope,
        ),
      ),
    }
  })
export const getTask = (ctx: Context, id: string) =>
  transact('readonly', (m, t) => readRun(ctx, m, t, id))
type Publication = {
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
    if (input.pack) {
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
    const d: Dataset = {
      name,
      id: prev?.id ?? crypto.randomUUID(),
      version: (prev?.version ?? 0) + 1,
      library: l.id,
      rows,
      kind: input.pack ? '科研' : '制度',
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
        documents(m, ctx.role, d.library).map((x) => x.key),
      )
    validateRules(d, s.rules)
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
      sourceAttempts = old.rows.map((r) => latest(r)?.id)
      if (
        s.mode === '模拟注入' &&
        !old.rows.some((r) => r.id === s.inject && latest(r)?.output?.sources.length)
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
      policy: d.kind === '科研' ? policy : '制度关键词与版本匹配 v1',
      revision: 1,
      started: Date.now(),
      state: '运行中',
      rows: d.rows.map((q) => ({ id: q.id, attempts: [], status: '待运行' })),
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
async function prepare(ctx: Context, id: string, index: number, token: string) {
  return transact('readonly', async (m, t) => {
    const run = await readRun(ctx, m, t, id)
    const row = run.rows[index]
    if (row.status !== '运行中' || latest(row)?.id !== token) throw Error('任务已变更')
    const qcase = dataset(await catalog(ctx, m, t), run.dataset).rows[index]
    const { rules, inject, target } = run
    const base = { qcase, rules, origin: target.app ? ('评测' as const) : ('调试' as const) }
    if (run.source) {
      const old = await readRun(ctx, m, t, run.source)
      const out = old.rows[index].attempts.find((a) => a.id === run.sourceAttempts?.[index])?.output
      if (!out) throw Error('原任务本题没有可回放的回答')
      if (inject === row.id) out.sources = []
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
      if (!preset) {
        s.editions = s.editions.filter((e) => !!editionId(e))
        if (!s.editions.length) throw Error('没有匹配的科研原件')
        const allowed = new Set(s.editions.map((e) => e.id))
        s.history = s.history.filter((h) => h.ids.every((id) => allowed.has(id)))
        s.findings = s.findings.filter((f) => f.papers.every((e) => allowed.has(e.id)))
      }
      const { q, shelf } = qcase.trial
        ? trialInput(s, name, library, qcase.trial, run.remote)
        : { shelf: s, q: { question: qcase.question, library, remote: run.remote } }
      const plan = preset ? askPreset(shelf, q) : planPaper(shelf, name, q)
      checkTransfer(m, q, plan)
      return { ...base, q, shelf, plan, preset }
    }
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
    const allowed = documents(m, ctx.role, library, owner).map((d) => d.key)
    if (
      [...turn.sources, ...turn.candidates, ...turn.context].some(
        (s) => s.summary || s.library !== library || !allowed.includes(refKey(s)),
      )
    )
      throw Error('证据无权访问或已失效')
    const retrieved = turn.candidates.map(refKey)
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
  let execution: Execution | undefined
  let result: Pick<Attempt, 'output' | 'checks' | 'error' | 'failure'>
  try {
    const p = await prepare(ctx, id, index, token)
    signal?.throwIfAborted()
    let output: Output
    if ('out' in p) output = p.out
    else {
      execution = beginExecution(p.plan, p.origin)
      const response = await consult(p.plan, p.q, signal, fetch, execution)
      const paper = p.qcase.trial
        ? capture(
            p.shelf,
            p.q,
            judge(p.shelf, p.qcase.trial, response, p.preset ? 'public' : 'library'),
          )
        : undefined
      output = {
        text: textOf(response),
        sources: response.facts.map((f) => f.source),
        retrieved: p.plan.facts.map((f) => refKey(f.source)),
        trace: execution,
        paper,
      }
    }
    const checks = scoreCase(p.qcase, output, p.rules)
    result = { output, checks }
  } catch (e) {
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
      ...c.tasks,
      ...saved.filter(
        (v) => v.target.library === presetId || v.access === m.knowledge.accessRevision,
      ),
    ]
      .filter((v) => {
        try {
          resolve(m, ctx.role, v.target)
          return true
        } catch {
          return false
        }
      })
      .map(({ id, name, started }) => ({ id, name, started }))
      .sort((a, b) => b.started - a.started)
    async function read(k: string): Promise<Snapshot> {
      if (!choices.some((v) => v.id === k))
        throw Error('记录不可用，请核对当前身份、资料版本和浏览器')
      if (saved.some((v) => v.id === k)) return t('meta').get(key(ctx, 'archive/' + k))
      const task = await readRun(ctx, m, t, k)
      return { task, dataset: dataset(c, task.dataset) }
    }
    const current = await read(id)
    const previous = other && id !== other ? await read(other) : undefined
    return { current, previous, choices: choices.filter((c) => c.id !== id) }
  })
