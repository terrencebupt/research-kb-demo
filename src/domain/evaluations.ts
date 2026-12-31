import type { Execution } from './paperExecution'
import type { ReportRow, Trial } from './paperBench'
import type { Source } from './agents'
import type { Role } from './model'

export type Gold = {
  endpoint: string
  optional: string
  risk: '低' | '中' | '高'
  editions: string[]
  equivalents: { primary: number; source: Source }[]
  author: Role
  ticket: string
  note: string
  version: number
}
export type Review = {
  gold?: Gold
  app: string
  answer: string
  previous?: import('./paperQA').PaperContext
  prior?: string
  work?: string
  action: '回答' | '拒答' | '澄清'
  forbid: string
  condition: string
  guards: string[]
  anchors: Source[]
  by: Role
  at: number
}
export type Case = {
  review?: Review
  id: string
  question: string
  expected: string
  evidence: string
  trial?: Trial
}
export type Dataset = {
  id: string
  version: number
  name: string
  library: string
  published: number
  rows: Case[]
  kind: '制度' | '科研'
}
export const dimensions = ['检索', '回答', '引用', '人工评审'] as const
export type Dimension = (typeof dimensions)[number]
export const modes = ['重新执行', '知识调试', '回放评分', '模拟注入'] as const
export type Mode = (typeof modes)[number]
export type Target = {
  app: string
  version: number
  library: string
  label: string
  revision: number
  config?: {
    recall: number
    limit: number
    weight: number
    aggregate: boolean
    rerank: boolean
    rankModel: string
    rounds: number
    promptVersion?: number
    near: number
  }
  scope: string
  model: string
  kind: Dataset['kind']
}
export type Settings = {
  retrievalOnly?: boolean
  caseIds?: string[]
  dataset: string
  target: Target
  rules: Dimension[]
  mode: Mode
  remote: boolean
  generate?: boolean
  source?: string
  inject?: string
}
export type Output = {
  text: string
  retrieved: string[]
  sources: Source[]
  trace: Execution
  pendingPaper?: import('./paperQA').PaperAnswer
  paper?: ReportRow
  checksTrace?: Execution
}
export type Checks = Partial<Record<Dimension, boolean>>
export type Attempt = {
  scoreError?: string
  id: string
  started: number
  ended?: number
  output?: Output
  error?: string
  failure?: Execution
  checks: Checks
  review?: { by: Role; note: string; at: number }
}
export type Row = {
  retryGrade?: string
  id: string
  status: '待运行' | '运行中' | '通过' | '未通过' | '失败' | '待评审' | '已取消'
  attempts: Attempt[]
}
export type Run = Settings & {
  frozen?: {
    actor: Role
    access: number
    library: string
    object: string
    operation: string
    standard: string
    count: number
  }
  exercise?: 'B01-E1'
  issueId?: string
  sealed?: boolean
  sourceAttempts?: (string | undefined)[]
  id: string
  started: number
  name: string
  version: number
  policy: string
  revision: number
  rows: Row[]
  state: '运行中' | '已暂停' | '已取消' | '已完成' | '待评审'
}
export const datasetKey = (d: Dataset) => d.id + '@' + d.version
export const refKey = (s: Pick<Source, 'item' | 'v'>) => s.item + '@' + s.v
export const latest = (r: Row) => r.attempts.at(-1)
export const sampleCases: Case[] = [
  { id: 'TR-01', question: '本次归档要交什么？', expected: '行程单|费用凭证', evidence: 'X@1' },
  { id: 'TR-02', question: '如何申请出差？', expected: '在出行前提交申请', evidence: 'Q@1' },
  { id: 'TR-03', question: '行程变更规则', expected: '说明原因|提交审批', evidence: 'K5@1' },
]
export function parseCases(raw: unknown, allowed: string[]): Case[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 500)
    throw Error('请导入 1 至 500 道题的 JSON 数组')
  const seen = new Set<string>()
  return raw.map((x, i) => {
    const prefix = '第 ' + (i + 1) + ' 行'
    if (!x || typeof x !== 'object') throw Error(prefix + '格式错误')
    function field(key: string, label: string, limit = 500, optional = false) {
      const value = x[key]
      if (optional && (value === undefined || value === '')) return ''
      if (typeof value !== 'string' || !value.trim() || value.length > limit)
        throw Error(prefix + label + '缺失或过长')
      return value.trim()
    }
    const id = field('id', '题号', 60)
    if (seen.has(id)) throw Error(prefix + '题号重复 · ' + id)
    seen.add(id)
    const question = field('question', '问题')
    const expected = field('expected', '预期关键词', 500, true)
    if (expected && expected.split('|').some((v) => !v.trim()))
      throw Error(prefix + '关键词不能为空')
    const evidence = field('evidence', '证据', 160, true)
    if (evidence && !allowed.includes(evidence))
      throw Error(prefix + '证据无效或无权查看 · ' + evidence)
    return { id, question, expected, evidence }
  })
}
export function range(d: Dataset, ids?: string[]) {
  if (ids === undefined) return d.rows
  if (!Array.isArray(ids) || !ids.length || ids.length > d.rows.length)
    throw Error('请选择有效题号')
  const keep = new Set(ids)
  const rows = d.rows.filter((q) => keep.has(q.id))
  if (rows.length !== ids.length) throw Error('题号重复或不在当前题集')
  return rows
}
export function readable(d: Pick<Dataset, 'rows'>, docs: { key: string }[]) {
  const keys = new Set(docs.map((i) => i.key))
  return d.rows.every(
    (q) =>
      (!q.evidence || keys.has(q.evidence)) &&
      (!q.review ||
        (q.review.guards.every((k) => keys.has(k)) &&
          q.review.anchors.every((x) => keys.has(refKey(x))) &&
          (q.review.gold?.equivalents ?? []).every((e) => keys.has(refKey(e.source))))),
  )
}
export function validateRules(d: Dataset, rules: Dimension[]) {
  if (
    !rules.length ||
    new Set(rules).size !== rules.length ||
    rules.some((v) => !dimensions.includes(v))
  )
    throw Error('请选择有效的评分规则')
  if (d.kind === '科研') return
  for (const c of d.rows) {
    if (rules.includes('回答') && !c.expected)
      throw Error(c.id + ' 缺少预期关键词，请补充或关闭回答评分')
    if ((rules.includes('检索') || rules.includes('引用')) && !c.evidence)
      throw Error(c.id + ' 缺少预期证据，请补充或关闭相应评分')
  }
}
export function scoreCase(c: Case, out: Output, rules: Dimension[]): Checks {
  const checks: Checks = {}
  if (c.trial) {
    const p = out.paper
    if (!p) throw Error('缺少科研评分记录')
    if (rules.includes('检索')) checks.检索 = !p.missing.length
    if (rules.includes('回答'))
      checks.回答 =
        p.covered === p.required &&
        !p.wrongVersion &&
        !p.issues.some((s) => !['引用或数值未验证', '原文落点错误'].includes(s))
    if (rules.includes('引用'))
      checks.引用 =
        p.correct === p.cited &&
        p.links === p.landed &&
        !p.verification?.errors.length &&
        !p.bindings?.some((b) => b.error) &&
        out.sources.length === p.links &&
        !p.wrongVersion
  } else if (c.review) {
    const r = c.review
    const matches = (s: Source, v: Source) =>
      s.library === v.library &&
      refKey(s) === refKey(v) &&
      s.fingerprint === v.fingerprint &&
      s.page === v.page &&
      s.anchorStart === v.anchorStart &&
      s.path === v.path &&
      s.quote === v.quote
    const groups = r.anchors.map((s, i) => [
      s,
      ...(r.gold?.equivalents ?? []).filter((e) => e.primary === i).map((e) => e.source),
    ])
    if (rules.includes('检索'))
      checks.检索 = r.anchors.length
        ? groups.every((g) => g.some((x) => out.retrieved.includes(refKey(x))))
        : !out.retrieved.length
    if (rules.includes('引用'))
      checks.引用 =
        groups.every((g) => g.some((x) => out.sources.some((v) => matches(x, v)))) &&
        out.sources.every((v) => groups.some((g) => g.some((x) => matches(x, v))))
    if (rules.includes('回答'))
      checks.回答 =
        (r.action === '回答' ? out.sources.length > 0 : !out.sources.length) &&
        c.expected.split('|').every((k) => out.text.includes(k.trim())) &&
        !r.forbid.split('|').some((k) => k.trim() && out.text.includes(k.trim()))
  } else {
    if (rules.includes('检索')) checks.检索 = out.retrieved.includes(c.evidence)
    if (rules.includes('回答'))
      checks.回答 = c.expected.split('|').every((k) => out.text.includes(k.trim()))
    if (rules.includes('引用'))
      checks.引用 = out.sources.some((s) => refKey(s) === c.evidence && !!s.quote && !!s.path)
  }
  return checks
}
export function settle(run: Run) {
  if (run.rows.some((r) => r.status === '待运行' || r.status === '运行中')) return
  run.state = run.rows.some((r) => r.status === '待评审') ? '待评审' : '已完成'
}
export function accept(
  run: Run,
  row: Row,
  token: string,
  result: Pick<Attempt, 'output' | 'checks' | 'error' | 'failure' | 'scoreError'>,
) {
  const a = latest(row)
  if (run.state !== '运行中' || row.status !== '运行中' || !a || a.id !== token)
    throw Error('任务已变更，迟到结果已丢弃')
  Object.assign(a, result, { ended: Date.now() })
  delete row.retryGrade
  row.status = !result.output
    ? '失败'
    : result.scoreError || run.rules.includes('人工评审')
      ? '待评审'
      : Object.values(result.checks).every(Boolean)
        ? '通过'
        : '未通过'
  run.revision++
  settle(run)
}
export type Action =
  | { op: '暂停' | '继续' | '取消' | '重试'; id?: string; approved?: boolean }
  | { op: '重试评分'; id: string }
  | { op: '评审'; id: string; pass: boolean; note: string }
export function control(run: Run, revision: number, x: Action, actor: Role) {
  if (run.sealed) throw Error('审批记录已锁定，请重开问题并创建新任务')
  if (run.revision !== revision || run.state === '已取消') throw Error('任务状态已变化，请刷新')
  if (x.op === '重试评分') {
    const row = run.rows.find((r) => r.id === x.id)
    const last = row && latest(row)
    if (
      run.state !== '待评审' ||
      !row ||
      row.status !== '待评审' ||
      !last?.scoreError ||
      !last.output
    )
      throw Error('没有可重试的评分记录')
    row.retryGrade = last.id
    row.status = '待运行'
    run.state = '运行中'
  } else if (x.op === '评审') {
    const row = run.rows.find((r) => r.id === x.id)
    const a = row && latest(row)
    if (
      !row ||
      row.status !== '待评审' ||
      !a?.output ||
      a.scoreError ||
      !x.note.trim() ||
      x.note.length > 500
    )
      throw Error('请选择待评审题目并填写评审意见')
    a.checks.人工评审 = x.pass
    a.review = { at: Date.now(), by: actor, note: x.note.trim() }
    row.status = Object.values(a.checks).every(Boolean) ? '通过' : '未通过'
    settle(run)
  } else if (x.op === '继续' || x.op === '重试') {
    if (run.remote && !x.approved) throw Error('请确认本次模型调用费用')
    if (x.op === '继续' && run.state !== '已暂停') throw Error('任务未暂停')
    if (x.op === '重试') {
      const row = run.rows.find((r) => r.id === x.id)
      if (
        !row ||
        !['失败', '未通过'].includes(row.status) ||
        ['运行中', '已暂停'].includes(run.state)
      )
        throw Error('当前题目不可重试')
      row.status = '待运行'
    }
    run.state = '运行中'
  } else {
    if (x.op !== '暂停' && x.op !== '取消') throw Error('未知操作')
    if (run.state !== '运行中' && !(x.op === '取消' && ['已暂停', '待评审'].includes(run.state)))
      throw Error('任务已结束')
    run.state = x.op === '暂停' ? '已暂停' : '已取消'
    for (const row of run.rows) {
      if (row.status === '运行中') {
        Object.assign(latest(row)!, { ended: Date.now(), error: '已' + x.op })
        row.status = '待运行'
      }
      if (x.op === '取消' && (row.status === '待运行' || row.status === '待评审'))
        row.status = '已取消'
    }
  }
  run.revision++
}
