import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { validate, type Context } from './service'
import { canInspectAgent } from './agentAnswers'
import { agents, official } from '../domain/agents'
import { canViewTurn } from '../domain/citations'
import { roles, type Meta, type Role } from '../domain/model'
import { presetId } from '../domain/paperSources'
import { paperShelf } from './paperLinks'
import { sensitiveHit } from '../domain/system'
import { catalog, targets, key, dataset, save } from './evaluations'
import {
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
  identity,
  edition,
  baseline,
  regression,
  type Origin,
  type Issue,
  type Command,
} from '../domain/issues'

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
  if (v.kind === '科研') return false
  // A newer library may add items. It must not expose a removed or inaccessible source.
  const [, before, owner] = JSON.parse(v.scope),
    [, after, now] = JSON.parse(current.scope)
  return owner === now && before.every((id: string) => after.includes(id))
}
type Evidence = {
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
    check(permitted(m, r, task.target) && (!original || same(original, task.target)))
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
    if (simulation) {
      const base = await snapshot(m, t, creator, task.source!)
      const original = base.task.rows[i]?.attempts.find((x) => x.id === task.sourceAttempts?.[i])
      check(same(task.target, base.task.target) && original)
      if (original.output?.sources.length && scoreCase(d.rows[i], original.output, ['引用']).引用)
        restored = base.task.id + ' / ' + original.id
    }
    return {
      target: task.target,
      batch,
      question: d.rows[i].question,
      detail: a.error || a.output?.text || '未通过',
      simulation,
      restored,
      annotation: !simulation ? a.output?.paper?.review?.revision : undefined,
    }
  }
  const app = agents(m).find((a) => a.id === o.app)
  const turn = app?.turns.find((x) => x.id === o.turn)
  check(app && turn && official(turn) && canInspectAgent(app, r) && canViewTurn(m, r, turn, app))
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
    return {
      ...common,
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
  const { batch, ...info } = e
  const c: Book = (await read(m, t, r, 'index')) ?? { datasets: [], tasks: [] }
  const options = c.tasks.filter(
    (x) =>
      x.state === '已完成' &&
      same(i.original, x.target) &&
      !['模拟注入', '回放评分'].includes(x.mode) &&
      !x.issueId,
  )
  const test = i.tests
  let results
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
    results = regression(i, one.task, all.task)
  }
  return { issue: i, info, choices, current, docs, options, results, batch }
}
export const issueBoard = (ctx: Context, id = '', origin?: Origin) =>
  transact('readonly', async (m, t) => {
    const all = await list(m, t, ctx)
    const rows: { id: string; state: string; label: string; owner?: Role }[] = []
    let detail: Omit<Awaited<ReturnType<typeof inspect>>, 'batch'> | undefined
    const selected = origin ? all.find((x) => identity(x.source) === identity(origin))?.id : id
    for (const i of all) {
      if (![i.creator, i.owner].includes(ctx.role)) continue
      try {
        const v = await inspect(m, t, ctx.role, i)
        rows.push({
          id: i.id,
          label: i.source.kind + ' · ' + edition(i.original),
          owner: i.owner,
          state: i.outcome || i.fix?.kind || '待处理',
        })
        if (i.id === selected)
          detail = {
            issue: i,
            info: v.info,
            choices: v.choices,
            current: v.current,
            docs: v.docs,
            options: v.options,
            results: v.results,
          }
      } catch {
        rows.push({ id: i.id, label: '原记录、权限或材料已变化，禁止关单', state: '不可用' })
      }
    }
    if (selected && !detail) check(false, '原记录、权限或材料已变化，禁止关单')
    const preview =
      origin && !selected ? await evidence(m, t, ctx.role, ctx.role, origin) : undefined
    return {
      rows,
      detail,
      preview: preview && { question: preview.question, detail: preview.detail },
    }
  })
function log(i: Issue, r: Role, text: string) {
  i.revision++
  i.events.push({ by: r, at: Date.now(), text })
}
export const registerIssue = (ctx: Context, o: Origin) =>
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
      owner: r,
      revision: 0,
      events: [],
      decisions: {},
    }
    if (e.batch) i.baseline = baseline(e.batch.task, r)
    log(i, r, '登记' + o.kind + ' · ' + edition(i.original) + ' · ' + o.ref)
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
    const { info, choices, current, docs, options, results, batch } = await inspect(m, t, r, i)
    check(i.outcome ? x.op === '重开' : x.op !== '重开', '请检查关单状态')
    check(i.owner === r || x.op === '分派' || x.op === '重开', '仅处理人可执行')
    let text: string = x.op
    const note = 'note' in x ? clean(m, x.note) : ''
    check(note || ['分派', '脱敏', '验证'].includes(x.op), '请填写操作理由')
    const c = await catalog(ctx, m, t)
    switch (x.op) {
      case '分派':
        check(choices.includes(x.owner), '处理人无权查看原记录')
        check(!i.tests, '验证期间请由原处理人完成复测')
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
        i.fix = { kind: x.kind, target: current, from, to, note }
        delete i.tests
        i.decisions = {}
        text += ' · ' + x.kind + ' · ' + from + ' → ' + to + ' · ' + note
        break
      }
      case '验证':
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
        const f = i.fix
        check(f, '请先关联变更')
        if (f.kind === '模拟注入') {
          check(info.restored && f.to === '恢复 · ' + info.restored)
          i.outcome = '模拟恢复'
        } else if (f.kind === '标注争议') {
          check(info.annotation === f.to)
          i.outcome = '重新标注'
        } else {
          check(same(current, f.target), '修复版本已变化，需重新验证')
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
        delete i.outcome
        delete i.tests
        delete i.fix
        i.decisions = {}
        text += ' · ' + note
        break
      default:
        throw Error('无效操作')
    }
    log(i, r, text)
    await t('meta').put(all, index(m))
  })
