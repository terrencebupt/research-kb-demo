import type { Edition } from './paperLinks'
import { significant, type Outcome, type Estimate } from './paperClaims'
import type { Role } from './model'

export const policy = 'clinical-1'
export type Category =
  | '方向反转'
  | '显著性变化'
  | '统计口径变化'
  | '数值修订'
  | '结果一致'
  | '证据不足'
  | '撤回声明'
  | '更正声明'
export type Difference = {
  category: Category
  reason: string
  left?: Outcome
  right?: Outcome
  tableRows?: [Outcome[], Outcome[]]
  endpoint: string
}
export type Verdict =
  '确认问题' | '确认差异' | '标记误报' | '证据不足' | '重新打开' | '分派' | '提交复核' | '退回'
// Only newly written decisions carry an explicit workflow outcome.
export const reviewStage = {
  确认问题: '待分派',
  分派: '处理中',
  提交复核: '待验收',
  退回: '处理中',
  确认差异: '已关闭',
  标记误报: '已关闭',
  证据不足: '已关闭',
  重新打开: '待确认',
} as const satisfies Record<Verdict, string>
export type ReviewEntry = {
  workflow?: (typeof reviewStage)[Verdict]
  issueId?: string
  revisions?: number[]
  endpoint?: string
  category?: Category
  library: string
  items: string[]
  stamp: string
  action: Verdict
  actor: Role
  at: string
  note: string
  assignee?: Role
}
export const statuses: Record<Verdict, string> = {
  确认问题: '待分派',
  确认差异: '已确认',
  标记误报: '已忽略',
  证据不足: '证据不足',
  重新打开: '待确认',
  分派: '处理中',
  提交复核: '待验收',
  退回: '处理中',
}
export const pendingStatus = (s: string) => ['待确认', '待分派', '处理中', '待验收'].includes(s)
const key = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '')
const treatment = (s: string) =>
  key(s)
    .replace('emt/tnf', 'ftc/tdf')
    .replace('colchicine', 'colch')
    .replace('rosuvastatin', 'rosuv')
    .replace('standardofcare', 'soc')
const aligned = (a: Outcome, b: Outcome) =>
  !!a.endpoint.trim() &&
  !!a.arm.trim() &&
  !!a.control.trim() &&
  treatment(a.arm) !== treatment(a.control) &&
  key(a.endpoint) === key(b.endpoint) &&
  key(a.timeWindow ?? '') === key(b.timeWindow ?? '') &&
  treatment(a.arm) === treatment(b.arm) &&
  treatment(a.control) === treatment(b.control)
const direction = (e: Estimate) => Math.sign(e.value - (e.metric.endsWith('RD') ? 0 : 1))
function validCount(c: string) {
  const m = c.match(/^(\d+)\/(\d+)$/)
  return !!m && Number(m[2]) > 0 && Number(m[1]) <= Number(m[2])
}
function eventDirection(o: Outcome) {
  const [x, y] = o.counts.map((c) => c.split('/').map(Number))
  return Math.sign(x[0] * y[1] - y[0] * x[1])
}
export function classify(left: Outcome, right: Outcome): Category {
  const a = left.estimates[0],
    b = right.estimates[0]
  if (
    !aligned(left, right) ||
    !a ||
    !b ||
    ![...left.counts, ...right.counts].every(validCount) ||
    left.counts.some((c, i) => c.split('/')[1] !== right.counts[i].split('/')[1]) ||
    significant(a) === undefined ||
    significant(b) === undefined
  )
    return '证据不足'
  // Metric labels already encode aRD vs RD. Explicit units and adjustment
  // metadata, when available, must agree before any numeric comparison.
  const basis = (e: Estimate) => [e.metric, e.unit?.trim(), e.adjustment?.trim()].join('|')
  if (basis(a) !== basis(b)) return '统计口径变化'
  if (
    left.estimates.length !== right.estimates.length ||
    left.estimates.some(
      (e, i) =>
        basis(e) !== basis(right.estimates[i]) ||
        significant(e) === undefined ||
        significant(right.estimates[i]) === undefined,
    )
  )
    return '证据不足'
  const side = (e: Estimate, o: Outcome) => (e.metric === 'P' ? eventDirection(o) : direction(e))
  if (side(a, left) * side(b, right) < 0) return '方向反转'
  if (significant(a) !== significant(b)) return '显著性变化'
  const values = (o: Outcome) =>
    JSON.stringify([o.counts, o.estimates.map((e) => [e.metric, e.value, e.ci])])
  return values(left) === values(right) ? '结果一致' : '数值修订'
}
const reasons: Record<Category, string> = {
  方向反转: '相同口径的效应估计或事件率差方向相反。请核对分组顺序与置信区间。',
  显著性变化: '同一口径下，统计显著性发生变化。未达显著不能据此判定无效。',
  统计口径变化: '指标定义、单位或调整方式不同，不可直接相减，也不能据此判定疗效方向反转。',
  数值修订: '数值或区间有变化，所比较的主要指标未触发方向反转或显著性变化。',
  结果一致: '该行的事件数与已提取统计量相同，仅代表本行核验结果。',
  证据不足: '无法唯一对齐研究组、对照组、终点、样本量或统计量。请核对原文后补充证据。',
  撤回声明: '撤回材料只供追溯。请确认受影响的版本，勿将撤回状态扩展到整项研究。',
  更正声明: '请核对更正范围和原版出处，勿以更正声明替代研究结果。',
}
export function compareOutcomes(a: Edition, b: Edition): Difference[] {
  const left = a.results?.outcomes || [],
    right = b.results?.outcomes || []
  const output: Difference[] = []
  const insufficient: Difference = {
    endpoint: '待核验终点',
    category: '证据不足',
    reason: reasons['证据不足'],
  }
  if (
    a.results?.population &&
    b.results?.population &&
    a.results.population !== b.results.population
  )
    return [
      {
        ...insufficient,
        reason:
          '两版分析人群不同（' +
          a.results.population +
          ' 人与 ' +
          b.results.population +
          ' 人），需核对纳入范围和终点。',
      },
    ]
  if (a.registration && b.registration && a.registration !== b.registration) return [insufficient]
  for (const o of left) {
    const matches = right.filter((r) => aligned(o, r))
    if (!matches.length) continue
    if (matches.length > 1 || left.filter((r) => aligned(r, o)).length > 1) {
      if (!output.includes(insufficient)) output.push(insufficient)
      continue
    }
    const other = matches[0]
    const category = classify(o, other)
    const x = o.estimates[0],
      y = other.estimates[0]
    let reason = reasons[category]
    if (category === '统计口径变化') {
      reason = x.metric + ' 与 ' + y.metric + ' 的' + reason
      if (x.metric === 'aRD' && y.metric === 'HR')
        reason +=
          ' aRD 是调整后的绝对风险差，aRR 是调整后的风险比，HR 比较随访期间的瞬时风险，RD 是绝对风险差。'
      const absolute = other.estimates.find((e) => e.metric === 'RD')
      if (y.metric === 'HR' && significant(y) && absolute && significant(absolute) === false)
        reason += ' 后一版 HR 达到显著，绝对风险差的区间仍包含 0。'
    }
    output.push({ category, reason, endpoint: o.endpoint, left: o, right: other })
  }
  // For a whole table with identical extracted rows, a one-arm section
  // anchor opposite a full two-arm heading needs ONE provenance check.
  // Never label the per-arm n as the population or suppress a numeric change.
  const partialHeader = (o: Outcome) =>
    /^\(n\s*=\s*\d+\)$/i.test(o.estimates[0].anchor.section.trim())
  const fullHeader = (o: Outcome) =>
    o.estimates[0].anchor.section.match(/\(n\s*=\s*\d+\)/gi)?.length === 2
  if (
    output.length > 1 &&
    output.length === left.length &&
    output.length === right.length &&
    output.every((d) => d.category === '结果一致') &&
    [left, right].every(
      (rows) =>
        rows[0].estimates[0].anchor.locator &&
        rows.every(
          (o) =>
            o.estimates[0].anchor.locator === rows[0].estimates[0].anchor.locator &&
            o.estimates[0].anchor.page === rows[0].estimates[0].anchor.page,
        ),
    ) &&
    ((left.every(partialHeader) && right.every(fullHeader)) ||
      (right.every(partialHeader) && left.every(fullHeader)))
  ) {
    return [
      {
        ...insufficient,
        endpoint: '表头与组别核验',
        tableRows: [left, output.map((d) => d.right!)],
        reason:
          '已提取的各行数值一致。一侧的原文定位仅保留单组表头，请核对两份原表的治疗组与对照组。此项只核验来源，不代表研究结论变化。',
      },
    ]
  }
  return output.length ? output : [insufficient]
}
export function noticeFor(e: Edition): Difference | undefined {
  const category =
    e.fields.kind === '更正声明'
      ? '更正声明'
      : e.fields.kind === '撤回声明' || e.results?.withdrawal
        ? '撤回声明'
        : undefined
  if (category)
    return {
      category,
      reason: reasons[category],
      endpoint: category === '撤回声明' ? '撤回范围' : '更正范围',
    }
}
export function actionsFor(
  state: string,
  manager: boolean,
  mine: boolean,
  category: Category,
): Verdict[] {
  if (state === '无变化') return []
  if (!pendingStatus(state)) return manager ? ['重新打开'] : []
  const actions: Verdict[] = []
  if (manager) {
    if (state === '待确认') actions.push('确认问题')
    if (state !== '处理中' && state !== '待分派') {
      if (category !== '证据不足' && category !== '结果一致') actions.push('确认差异')
      actions.push('标记误报', '证据不足')
    }
    if (state === '待验收') actions.push('退回')
    else actions.push('分派')
  }
  if (mine && state === '处理中') actions.push('提交复核')
  return actions
}
