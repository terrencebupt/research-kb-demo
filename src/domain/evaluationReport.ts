import { safeText } from './retrievalTrace'
import { latest, type Run, type Dataset, type Case, type Row, type Attempt } from './evaluations'
import { standardDescription, bench, previousBad, type ReportRow } from './paperBench'
import type { Batch } from '../application/paperBench'
import { textOf } from './paperQA'
import { presetId } from './paperSources'

export type Snapshot = {
  tracking?: { id: string; state: string; related?: string }[]
  task: Run
  dataset: Dataset
  legacy?: boolean
}
export type Point = { id: string; label: string; hit: boolean; anchor?: string }
export type Item = { question: Case; row: Row; attempt?: Attempt; report: Snapshot }
export const changes = ['新增失败', '修复', '持续失败', '两次均通过', '不可比'] as const
export const metrics = [
  '题目通过',
  '观点覆盖',
  '引用正确',
  '原文落点',
  '版本不符',
  '差异漏报',
  '差异误报',
  '漏报撤回',
  '缺引',
  '无法验证',
  '系统补齐',
  '执行失败',
] as const
export type Metric = (typeof metrics)[number] | '检索命中' | '回答通过' | '差异完整'
export const definitions: Record<Metric, string> = {
  题目通过: '严格通过题数 / 计划题数。执行失败保留在计划分母中。',
  观点覆盖: '已覆盖必答观点 / 全部必答观点。',
  引用正确:
    '有证据支持且稿件归属正确的已答观点 / 需核验的已答观点。同一组事件数的多条证据合并为一个观点。',
  原文落点: '目标正确的链接 / 实际检查的链接。缺引不算链接，公开 PDF 仅核到页。',
  版本不符:
    '跨版错引题数 / 有版本要求且能够判定的题数。同题多处错引只计一次，单纯缺引或无法验证另报。',
  差异漏报: '未正确提示变化的题数 / 应提示统计口径或显著性变化的题数。',
  差异误报: '误报变化的题数 / 明确无差异的对照题数。',
  漏报撤回: '遗漏撤回提示或有效依据的题数 / 需提示撤回的题数。',
  缺引: '缺少出处的观点 / 需核验的已答观点。',
  无法验证: '无法核验文件或行位置的观点 / 需核验的已答观点。历史未采集的明细不补算。',
  系统补齐: '模型漏选后系统追加的证据条数，每次补齐按证据编号列出。',
  执行失败: '执行失败题数 / 计划题数。失败与评分未通过分列。',
  检索命中: '命中指定证据的题数 / 检索评分题数。',
  回答通过: '回答通过题数 / 回答评分题数。',
  差异完整: '历史口径，整题通过且引用齐全的应提示题数 / 应提示题数。',
}
export const negative: Metric[] = [
  '版本不符',
  '缺引',
  '无法验证',
  '差异误报',
  '差异漏报',
  '漏报撤回',
  '执行失败',
]
export const groups = [
  '全部',
  '通过',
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
    now.report.dataset.library !== old.report.dataset.library ||
    JSON.stringify(now.question.review) !== JSON.stringify(old.question.review) ||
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
  if (m === '执行失败') return one(row.status === '失败', attempt?.error || row.id)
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
  const trial = question.trial
  const checks = p.verification?.checks
  const missing = (i: number) => !out.sources[i]?.path || checks?.[i]?.error === '缺引'
  const unknown = (i: number) => !missing(i) && checks?.[i]?.error === '无法验证'
  if (
    ['引用正确', '原文落点', '版本不符', '缺引', '无法验证'].includes(m) &&
    !rules.includes('引用')
  )
    return []
  if (['差异完整', '差异漏报', '差异误报', '漏报撤回'].includes(m) && !rules.includes('回答'))
    return []
  if (m === '观点覆盖' && !rules.includes('回答') && !rules.includes('检索')) return []
  if (m === '版本不符') {
    if (!trial.required.length || !checks?.length) return []
    const wrong = checks.some((x, i) => !missing(i) && !unknown(i) && x.foreign)
    if (!wrong && checks.some((_, i) => missing(i) || unknown(i))) return []
    return one(wrong || p.wrongVersion, trial.question)
  }
  if (m === '差异漏报')
    return ['method', 'significance'].includes(trial.difference)
      ? one(p.difference !== trial.difference, trial.question)
      : []
  if (m === '差异误报')
    return trial.difference === 'unchanged'
      ? one(['method', 'significance'].includes(p.difference), trial.question)
      : []
  if (m === '漏报撤回') {
    if (!trial.required.some((k) => k === 'withdraw') || !p.verification) return []
    const index = checks?.findIndex((v) => v.key === 'withdraw') ?? -1
    return one(p.verification.missedWithdrawal || index < 0 || missing(index), trial.question)
  }
  if (m === '系统补齐')
    return (out.trace?.restored ?? p.rawMissing ?? []).map((id) => ({
      id: row.id,
      label: id + ' · ' + (p.answer?.facts.find((f) => f.id === id)?.text || trial.question),
      hit: true,
      anchor: 'claim-' + id,
    }))
  if ((m === '缺引' || m === '无法验证') && !checks) return []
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
    if (links && missing(i)) return []
    const fact = p.answer?.facts[i]
    const members =
      fact?.metric === 'count' && !links
        ? p.proofs!.flatMap((y, j) => (y.key === x.key ? [j] : []))
        : [i]
    const absent = members.some(missing)
    const unverified = members.some(unknown)
    const valid = members.every(
      (j) =>
        !missing(j) &&
        !checks?.[j]?.error &&
        !p.bindings?.find((b) => b.id === p.proofs![j].id)?.error,
    )
    return [
      {
        id: row.id,
        label: x.id + ' · ' + (p.answer?.facts[i]?.text || x.label),
        anchor: 'claim-' + x.id,
        hit:
          m === '缺引'
            ? absent
            : m === '无法验证'
              ? unverified
              : valid && (links ? x.landed : x.correct),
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
    ratio:
      metric === '系统补齐' && lines.some((l) => l.now?.attempt?.output?.paper?.rawMissing)
        ? hits + ' 次'
        : all.length
          ? hits + '/' + all.length
          : '不适用',
    definition:
      metric === '引用正确' && lines.some((l) => l.now && !l.now.question.trial)
        ? '引用通过题数 / 引用评分题数。'
        : definitions[metric],
  }
}
export function executionDifference(line: Line) {
  const a = line.old?.attempt,
    b = line.now?.attempt
  const left = a?.output?.trace ?? a?.failure,
    right = b?.output?.trace ?? b?.failure
  if (!left || !right) return '执行轨迹不完整，无法核对节点差异。'
  if (line.old?.report.task.exercise !== line.now?.report.task.exercise) {
    const failed = (line.old?.report.task.exercise ? a : b)?.output?.checksTrace?.nodes.find(
      (x) => x.state === '失败',
    )
    if (failed) return '错引副本的失败节点 · ' + failed.name + ' · ' + failed.detail
  }
  if (left.id === right.id) return '两次评分使用同一次执行。'
  for (let i = 0; i < Math.max(left.nodes.length, right.nodes.length); i++) {
    const before = left.nodes[i],
      after = right.nodes[i]
    if (
      before?.name !== after?.name ||
      before?.state !== after?.state ||
      before?.detail !== after?.detail
    ) {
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
  check('模式', (x) => [
    x.report.task.mode,
    x.report.task.remote,
    !!x.report.task.generate,
    x.report.task.inject,
  ])
  check('回答', (x) => x.attempt?.output?.text)
  check('引用', (x) => x.attempt?.output?.sources)
  check('治理状态', (x) => x.attempt?.output?.paper?.answer?.decision?.status)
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

export const filters = {
  edition: ['正式版', '预印本', '撤回声明'],
  result: ['通过', '未通过', '失败', '待评审', '待运行', '运行中', '已取消'],
  faultType: [
    '执行失败',
    '版本不符',
    '材料缺失',
    '检索未命中',
    '回答不符',
    '观点支持不足',
    '引用不符',
    '落点错误',
    '人工驳回',
    '缺引',
    '无法验证',
    '漏报撤回',
    '同稿错指标',
    '错终点或表格行',
    '实际目标错',
  ],
  progress: ['未登记', '待处理', '处理中', '已关闭'],
}
export function details(item: Item) {
  const p = item.attempt?.output?.paper,
    checks = item.attempt?.checks,
    c = item.question
  const errors = [
    item.row.status === '失败' && '执行失败',
    p?.wrongVersion && '版本不符',
    (p?.issues.includes('所需原件未入库') || item.attempt?.error?.includes('科研原件')) &&
      '材料缺失',
    checks?.检索 === false && '检索未命中',
    checks?.回答 === false && (item.report.task.exercise ? '观点支持不足' : '回答不符'),
    checks?.引用 === false && '引用不符',
    (p?.proofs?.some((x) => !x.landed) || p?.bindings?.some((b) => b.error)) && '落点错误',
    ...(p?.verification?.errors || []),
    p?.verification && item.attempt!.output!.sources.length < p.links && '缺引',
    checks?.人工评审 === false && '人工驳回',
  ].filter((x): x is string => !!x)
  const progress = item.report.tracking?.find((r) => r.id === item.row.id)?.state
  const versions = c.trial ? standardDescription(c.trial).versions : []
  return { errors, progress, versions }
}
export type Scope = Partial<Record<keyof typeof filters, string>> & {
  group?: string
  search?: string
  change?: string
  metric?: string
  part?: string
}
export function selectReport(current: Snapshot, previous: Snapshot | undefined, scope: Scope) {
  const lines = compare(current, previous).filter((l) => {
    const c = l.item.question
    const { errors, progress, versions } = details(l.item)
    if (scope.edition && !versions.includes(scope.edition)) return false
    if (scope.result && l.now?.row.status !== scope.result) return false
    if (scope.faultType && !errors.includes(scope.faultType)) return false
    if (scope.progress && scope.progress !== progress) return false
    if (
      scope.search &&
      !(c.id + ' ' + c.question).toLowerCase().includes(scope.search.trim().toLowerCase())
    )
      return false
    if (previous && scope.change && l.change !== scope.change) return false
    switch (scope.group) {
      case '通过':
        return verdict(l.now) === true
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
  const planned = current.task.rows.length
  const done = current.task.rows.filter((r) => ['通过', '未通过', '失败'].includes(r.status)).length
  const failed = current.task.rows.filter((r) => r.status === '失败').length
  const complete = current.task.state === '已完成' && done === planned
  const progress = { planned, done, failed, complete, state: current.task.state }
  const cards = !complete
    ? []
    : (current.dataset.kind === '科研' && current.dataset.rows.some((r) => r.trial)
        ? scope.metric === '差异完整'
          ? [...metrics, '差异完整' as const]
          : metrics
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
  return { cards, active, lines, visible, entries, progress }
}
export function exportReport(current: Snapshot, previous: Snapshot | undefined, scope: Scope) {
  const v = selectReport(current, previous, scope)
  const filters = { ...scope }
  delete filters.search
  return {
    task: current.task.id,
    comparison: previous?.task.id,
    dataset: current.task.dataset,
    policy: current.task.policy,
    reportRevision: 'EV5.1',
    verificationRevisions: [
      ...new Set(
        v.lines.flatMap((l) =>
          l.now?.attempt?.output?.paper?.verification?.revision
            ? [l.now.attempt.output.paper.verification.revision]
            : [],
        ),
      ),
    ],
    scope: filters,
    range: v.lines.map((l) => l.id),
    progress: v.progress,
    metrics: v.cards.map(({ metric, hits, total, ratio, definition }) => ({
      metric,
      hits,
      total,
      ratio,
      definition,
    })),
    objects: v.entries.map((entry) => ({ ...entry, label: safeText(entry.label) })),
    rows: v.visible.map((l) => ({
      id: l.id,
      question: safeText(l.item.question.question),
      status: l.now?.row.status,
      ...details(l.item),
      checks: l.now?.attempt?.checks,
      previous: previous ? l.old?.row.status : undefined,
      change: previous ? l.change : undefined,
    })),
  }
}
