import type { Case, Run, Target } from './evaluations'
import { latest } from './evaluations'
import type { Drill, Plan, ReviewInput } from './issueReview'
import type { Role } from './model'
export type Origin =
  | { kind: '反馈' | '执行失败'; app: string; turn: string; ref: string }
  | { kind: '评测'; run: string; row: string; ref: string }
export const identity = (o: Origin) =>
  JSON.stringify(o.kind === '评测' ? [o.kind, o.run, o.row, o.ref] : [o.kind, o.app, o.turn, o.ref])
export const responsibilities = [
  '知识维护',
  '知识治理',
  '检索与问答',
  '引用定位',
  '标注复核',
] as const
export type Responsibility = (typeof responsibilities)[number]
export type Repair = '知识修订' | '策略修订' | '标注争议' | '模拟注入'
export type Issue = {
  id: string
  source: Origin
  original: Target
  creator: Role
  owner: Role
  responsibility?: Responsibility
  retest?: { run: string; by: Role }
  plan?: Plan
  drill?: Drill
  governanceId?: string
  affectedWork?: string
  highRisk?: boolean
  contained?: boolean
  receipt?: string
  revision: number
  draft?: Case
  reviewed?: string
  baseline?: { run: string; by: Role; passed: string[] }
  fix?: { kind: Repair; from: string; to: string; target: Target; note: string }
  tests?: { single: string; full: string; by: Role }
  decisions: Record<string, string>
  outcome?:
    '知识修订已验证' | '策略修订已验证' | '重新标注' | '模拟恢复' | '演练已验收' | '仅补采已验收'
  events: { by: Role; at: number; text: string }[]
}
export type Command =
  | { op: '分派'; owner: Role; responsibility?: Responsibility }
  | { op: '脱敏'; question: string; expected: string; evidence: string }
  | { op: '复核'; note: string; baseline: string }
  | { op: '变更'; kind: Repair; note: string }
  | { op: '修订归因'; plan: Plan; note: string }
  | { op: '隔离风险'; note: string }
  | { op: '相关回归'; note: string }
  | { op: '对照执行'; input: ReviewInput; note: string }
  | { op: '验证' }
  | { op: '处置'; attempt: string; note: string }
  | { op: '关闭' | '重开'; note: string }
export function baseline(run: Run, by: Role) {
  if (
    run.state !== '已完成' ||
    !run.rows.every((r) => ['通过', '未通过', '失败'].includes(r.status))
  )
    throw Error('请先完成全量评测和评审')
  return { run: run.id, by, passed: run.rows.filter((r) => r.status === '通过').map((r) => r.id) }
}
export const edition = (v: Target) => v.label + ' · r' + v.revision
export function risk(run: Run, row: string, ref?: string) {
  const r = run.rows.find((x) => x.id === row)
  const p = (ref ? r?.attempts.find((x) => x.id === ref) : r && latest(r))?.output?.paper
  return !!(
    p?.wrongVersion ||
    p?.issues.some((t) => /撤回|错引|原文落点错误|版本不符/.test(t)) ||
    p?.verification?.checks.some((x) => x.error)
  )
}
export function regression(issue: Issue, single: Run, full: Run, origin?: Run) {
  const risks = full.rows
    .filter((x) => risk(full, x.id) && (!origin || !risk(origin, x.id)))
    .map((x) => x.id)
  const incompatible =
    origin &&
    [full, single].some(
      (x) =>
        x.policy !== origin.policy ||
        x.target.library !== origin.target.library ||
        x.source ||
        x.remote !== origin.remote ||
        !!x.generate !== !!origin.generate ||
        (issue.source.kind === '评测' && JSON.stringify(x.rules) !== JSON.stringify(origin.rules)),
    )
  const before = new Set(issue.baseline!.passed)
  const lost = full.rows
    .filter((r) => before.has(r.id) && ['未通过', '失败'].includes(r.status))
    .map((r) => {
      const attempt = latest(r)!.id
      return { id: r.id, attempt, decision: issue.decisions[attempt] }
    })
  const reason = incompatible
    ? '题目或标准变化，不可直接比较，请重建对照'
    : risks.length
      ? '存在新增高风险异常，需重新修复与回归'
      : single.state !== '已完成' || full.state !== '已完成'
        ? '请完成同题复测、全量回归和人工评审'
        : single.rows[0].status !== '通过' ||
            !full.rows.some((r) => r.id === single.rows[0].id && r.status === '通过')
          ? '原问题在复测和回归中均须通过'
          : lost.some((x) => !x.decision)
            ? '仍有未处置的新增退化'
            : ''
  return { lost, risks, reason, single: single.state, full: full.state }
}
