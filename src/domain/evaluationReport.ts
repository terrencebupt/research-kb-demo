import { latest, type Run, type Dataset, type Case, type Row, type Attempt } from './evaluations'
import { bench, previousBad, type ReportRow } from './paperBench'
import type { Batch } from '../application/paperBench'
import { textOf } from './paperQA'
import { presetId } from './paperSources'

export type Snapshot = { task: Run; dataset: Dataset; legacy?: boolean }
export type Point = { id: string; label: string; hit: boolean; anchor?: string }
export type Item = { question: Case; row: Row; attempt?: Attempt; report: Snapshot }
export const changes = ['新增失败', '修复', '持续失败', '两次均通过', '不可比'] as const
export const metrics = [
  '题目通过',
  '观点覆盖',
  '引用正确',
  '原文落点',
  '版本不符',
  '差异完整',
] as const
export type Metric = (typeof metrics)[number] | '检索命中' | '回答通过'
export const groups = [
  '全部',
  '未通过',
  '有上轮',
  '屏蔽来源',
  '无观点',
  '模型漏选',
  '历史 8 题',
] as const
export const parts = ['全部对象', '命中', '未命中'] as const
export function items(report: Snapshot) {
  const questions = new Map(report.dataset.rows.map((c) => [c.id, c]))
  return report.task.rows.map((row): Item => ({
    row,
    question: questions.get(row.id)!,
    attempt: latest(row),
    report,
  }))
}
export function verdict(item?: Item) {
  const status = item?.row.status
  if (status === '通过') return true
  if (status === '未通过' || status === '失败') return false
}
export function difference(now?: Item, old?: Item): (typeof changes)[number] {
  const a = verdict(now),
    b = verdict(old)
  if (
    !now ||
    !old ||
    a === undefined ||
    b === undefined ||
    now.question.id !== old.question.id ||
    now.question.question !== old.question.question ||
    now.report.dataset.kind !== old.report.dataset.kind ||
    JSON.stringify(now.question.trial) !== JSON.stringify(old.question.trial) ||
    now.question.expected !== old.question.expected ||
    now.question.evidence !== old.question.evidence ||
    now.report.task.policy !== old.report.task.policy ||
    [...now.report.task.rules].sort().join() !== [...old.report.task.rules].sort().join()
  )
    return '不可比'
  return a ? (b ? '两次均通过' : '修复') : b ? '新增失败' : '持续失败'
}
export function compare(report: Snapshot, base?: Snapshot) {
  const current = new Map(items(report).map((i) => [i.row.id, i]))
  const before = new Map((base ? items(base) : []).map((i) => [i.row.id, i]))
  return [...new Set([...current.keys(), ...before.keys()])].map((id) => {
    const now = current.get(id),
      old = before.get(id)
    return { id, now, old, item: (now || old)!, change: difference(now, old) }
  })
}
export type Line = ReturnType<typeof compare>[number]
export function points(item: Item, m: Metric): Point[] {
  const { row, attempt, question } = item
  const out = attempt?.output,
    p = out?.paper
  const one = (hit: boolean, label = row.id): Point[] => [{ id: row.id, label, hit }]
  if (m === '题目通过') return verdict(item) === undefined ? [] : one(verdict(item)!)
  if (!question.trial) {
    const rule =
      m === '检索命中' ? '检索' : m === '引用正确' ? '引用' : m === '回答通过' ? '回答' : undefined
    const check = rule && attempt?.checks[rule]
    return check === undefined
      ? []
      : one(check, m === '回答通过' ? question.expected : question.evidence)
  }
  if (!p || !out) return []
  const rules = item.report.task.rules
  if ((m === '引用正确' || m === '原文落点' || m === '版本不符') && !rules.includes('引用'))
    return []
  if (m === '差异完整' && !rules.includes('回答')) return []
  if (m === '观点覆盖' && !rules.includes('回答') && !rules.includes('检索')) return []
  if (m === '版本不符') return one(p.wrongVersion)
  if (m === '差异完整')
    return p.change === null ? [] : one(p.change && out.sources.length === p.links, p.difference)
  if (m === '观点覆盖')
    return (p.targets || []).map((t) => ({
      id: row.id,
      label: t.label,
      hit: t.hit,
      anchor: 'expected-' + t.key,
    }))
  const links = m === '原文落点'
  return (p.proofs || []).flatMap((x, i) => {
    if (!links && !x.counted) return []
    const src = out.sources[i]
    return [
      {
        id: row.id,
        label: x.id + ' · ' + (p.answer?.facts[i]?.text || x.label),
        anchor: 'claim-' + x.id,
        hit: !!src && (links ? x.landed : x.correct),
      },
    ]
  })
}
export function aggregate(lines: Line[], metric: Metric) {
  const all = lines.flatMap((l) => (l.now ? points(l.now, metric) : []))
  const hits = all.filter((v) => v.hit).length
  return {
    metric,
    all,
    hits,
    total: all.length,
    ratio: all.length ? hits + '/' + all.length : '未测',
  }
}
export function executionDifference(line: Line) {
  const a = line.old?.attempt,
    b = line.now?.attempt
  const left = a?.output?.trace ?? a?.failure,
    right = b?.output?.trace ?? b?.failure
  if (!left || !right) return '执行轨迹不完整，无法核对节点差异。'
  if (left.id === right.id) return '两次评分使用同一次执行。'
  for (let i = 0; i < Math.max(left.nodes.length, right.nodes.length); i++) {
    const before = left.nodes[i],
      after = right.nodes[i]
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      const label = (n: typeof before | undefined) =>
        n ? n.name + ' · ' + n.state + ' · ' + n.detail : '没有该节点'
      return '首个不同节点（第 ' + (i + 1) + ' 步）　' + label(before) + ' → ' + label(after)
    }
  }
  return '执行标识不同，已记录的节点内容一致。'
}
export function delta(line: Line) {
  const a = line.old,
    b = line.now
  if (!a || !b) return ['其中一次没有该题']
  const keys: string[] = []
  const check = (name: string, read: (x: Item) => unknown) => {
    if (JSON.stringify(read(a)) !== JSON.stringify(read(b))) keys.push(name)
  }
  check('题目', (x) => x.question)
  check('执行目标', (x) => x.report.task.target)
  check('评分规则', (x) => [x.report.task.rules, x.report.task.policy])
  check('模式', (x) => [x.report.task.mode, x.report.task.remote, x.report.task.inject])
  check('回答', (x) => x.attempt?.output?.text)
  check('引用', (x) => x.attempt?.output?.sources)
  check('执行记录', (x) => x.attempt?.output?.trace ?? x.attempt?.failure)
  check('判定', (x) => [x.row.status, x.attempt?.checks, x.attempt?.error])
  return keys
}

// Preserve completed research batches without generating answers for missing historical fields.
export function fromBatch(b: Batch, scope: string): Snapshot {
  const rows: Case[] = b.ids.map((id) => {
    const trial = bench.find((v) => v.id === id)
    if (!trial) throw Error('题集版本不可用')
    return { id, trial, question: trial.question, expected: '', evidence: '' }
  })
  const name = b.library === presetId ? '示范库回归' : '入库评测'
  const dataset: Dataset = {
    id: b.id,
    version: 1,
    library: b.library,
    kind: '科研',
    published: b.started,
    name,
    rows,
  }
  const task: Run = {
    id: b.id,
    started: b.started,
    dataset: b.id,
    version: 1,
    name,
    policy: b.policy,
    mode: '知识调试',
    rules: ['检索', '回答', '引用'],
    remote: b.remote,
    revision: 1,
    state: '已完成',
    target: {
      scope,
      app: '',
      version: 0,
      library: b.library,
      kind: '科研',
      label: name,
      model: b.remote ? '服务端核验' : '本地规则',
      revision: b.revision,
    },
    rows: rows.map((q) =>
      batchRow(
        q,
        b.rows.find((r) => r.id === q.id),
      ),
    ),
  }
  return { task, dataset, legacy: true }
}
function batchRow(c: Case, r?: ReportRow): Row {
  if (!r) return { id: c.id, status: '待运行', attempts: [] }
  const a = r.answer,
    e = a?.execution || r.failureTrace
  const attempt: Attempt = {
    id: e?.id || '',
    started: e?.started || 0,
    checks: {},
    failure: r.failureTrace,
    error: r.message,
  }
  if (a)
    attempt.output = {
      text: textOf(a),
      sources: a.facts.map((f) => f.source),
      paper: r,
      retrieved: r.retrieved,
      trace: a.execution!,
    }
  return { id: c.id, status: r.failed ? '失败' : r.pass ? '通过' : '未通过', attempts: [attempt] }
}

export type Scope = {
  group?: string
  search?: string
  change?: string
  metric?: string
  part?: string
}
export function selectReport(current: Snapshot, previous: Snapshot | undefined, scope: Scope) {
  const lines = compare(current, previous).filter((l) => {
    const c = l.item.question
    if (
      scope.search &&
      !(c.id + ' ' + c.question).toLowerCase().includes(scope.search.trim().toLowerCase())
    )
      return false
    if (previous && scope.change && l.change !== scope.change) return false
    switch (scope.group) {
      case '未通过':
        return verdict(l.now) === false
      case '有上轮':
        return !!c.trial?.previous
      case '屏蔽来源':
        return !!c.trial?.remove.length
      case '无观点':
        return l.item.attempt?.output?.paper?.answer?.facts.length === 0
      case '模型漏选':
        return !!l.item.attempt?.output?.paper?.rawMissing.length
      case '历史 8 题':
        return previousBad.includes(l.id)
      case '版本不符':
        return !!l.now?.attempt?.output?.paper?.wrongVersion
      default:
        return true
    }
  })
  const cards = (
    current.dataset.kind === '科研'
      ? metrics
      : (['题目通过', '检索命中', '回答通过', '引用正确'] as const)
  ).map((m) => aggregate(lines, m))
  const active = cards.find((c) => c.metric === scope.metric)
  const drill = active?.all.filter((x) =>
    scope.part === '命中' ? x.hit : scope.part === '未命中' ? !x.hit : true,
  )
  const order = drill ? new Set(drill.map((x) => x.id)) : undefined
  const visible = order ? lines.filter((l) => order.has(l.id)) : lines
  const entries =
    drill ||
    visible.map((l) => ({
      id: l.id,
      label: l.item.question.question,
      anchor: undefined,
      hit: verdict(l.now),
    }))
  return { cards, active, lines, visible, entries }
}
export function exportReport(current: Snapshot, previous: Snapshot | undefined, scope: Scope) {
  const v = selectReport(current, previous, scope)
  return {
    task: current.task.id,
    comparison: previous?.task.id,
    dataset: current.task.dataset,
    policy: current.task.policy,
    scope,
    range: v.lines.map((l) => l.id),
    metrics: v.cards.map(({ metric, hits, total, ratio }) => ({ metric, hits, total, ratio })),
    objects: v.entries,
    rows: v.visible.map((l) => ({
      id: l.id,
      question: l.item.question.question,
      status: l.now?.row.status,
      checks: l.now?.attempt?.checks,
      previous: previous ? l.old?.row.status : undefined,
      change: previous ? l.change : undefined,
    })),
  }
}
