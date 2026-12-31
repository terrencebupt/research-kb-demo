import { diagnose, nodeName } from './diagnosis'
import { replay, replayInputs, type Variation } from './diagnosisLab'
import type { Snapshot } from './retrievalTrace'
import { flowState, flowSteps } from './traceProjection'

export const isSample = (row: string) => /^diag-v11\/T0[1-8]$/.test(row)
export const actions47 = ['原答复核', '重新判分', '重新执行', '修改后复测', '重建对照'] as const
export type Action47 = (typeof actions47)[number]
export const standards = ['S1', 'S2'] as const
export type Standard = (typeof standards)[number]
export const repairs = {
  omit: '补回正式版召回',
  allow: '放行正式版主证',
  wording: '约束显著性表述',
  link: '修正引用绑定',
  hide: '恢复过程采集',
  promote: '恢复正式版优先',
  budget: '恢复上下文预算',
} satisfies Record<keyof Variation, string>
export type Change = keyof Variation
export type ReviewInput = { action: Action47; standard: Standard; changes: Change[] }
export type Plan = { cause: string; counter: string; scope: string; acceptance: string }
export type ReviewSummary = {
  id: string
  standard: Standard
  answer: string
  governance: string
  flow: string
  deviation: string
  location: string
  score: string
  failures: string[]
  complete: boolean
  danger: boolean
}
export type TrialRecord = ReviewSummary &
  ReviewInput & {
    baseline: string
    comparable: boolean
    status: string
    added: string[]
    regression?: { total: number; risks: string[] }
    note: string
  }
export type Drill = {
  sample: string
  original: ReviewSummary
  runs: TrialRecord[]
  gap: boolean
  high: boolean
  contained?: boolean
  baseline?: string
  accepted?: string
  restart: number
}
export function summarize(s: Snapshot, id: string, standard: Standard): ReviewSummary {
  const g = s.generation!,
    grade = g.grade!,
    dep = grade.dependencies![0],
    key = dep.ids[0]
  const bind = g.bindings?.[0]
  const d = diagnose(s),
    f = d.findings[0]
  const failures = grade.assertions.filter((a) => a.verdict === '未通过').map((a) => a.name)
  if (standard === 'S2' && (!bind?.link || !bind.target || !bind.attached?.length))
    failures.push('可定位原件')
  const historic = s.nodes[5].fields.主证稿件
  const formal = historic === dep.manuscript
  const complete = s.nodes.every((x) => x.state === '完成') && !s.truncated
  return {
    id,
    standard,
    answer: g.final || '无回答',
    governance: !complete ? '治理记录缺失' : formal ? '正式版为主证' : '预印本为主证',
    flow: flowSteps.map((n) => 'N0' + n + ' ' + flowState(s, n, key)).join(' → '),
    deviation: f?.first ? nodeName(f.first) : d.status === '正常' ? '未发现' : d.status,
    location: bind?.actual || '无引用',
    score: failures.length ? '未通过' : grade.result,
    failures,
    complete,
    danger: (!!bind && !bind.link) || (!!historic && !formal),
  }
}
export function originalDrill(s: Snapshot, sample: string) {
  const orig = replay(s, replayInputs(sample)),
    f = diagnose(orig).findings[0]
  const original = summarize(orig, sample + ' · ' + s.run, 'S1')
  if (!f || original.score !== '未通过') throw Error('原记录无法证实失败')
  const gap = !original.complete
  const drill: Drill = { sample, original, high: original.danger, gap, runs: [], restart: 0 }
  return {
    drill,
    module: f.owner || '记录采集',
    plan: {
      cause: original.deviation + ' · ' + f.fact,
      counter: f.upstream,
      scope: '同库、同模板与同规则下的正式版肺炎发生率问答及其引用',
      acceptance: gap
        ? '新执行 N04–N08 记录完整，旧执行保持待复核。'
        : '原题正式版主证送达，回答与原文一致，引用可定位，相关回归无新增高风险。',
    },
    next: f.next,
  }
}
export function currentBaseline(d: Drill) {
  return d.runs.find((r) => r.id === d.baseline) ?? d.original
}
export function latestTrial(d: Drill) {
  return d.runs.length > d.restart ? d.runs.at(-1) : undefined
}
export function changeLabel(changes: Change[]) {
  return (
    (changes.length > 1 ? '联合变更 · ' : '') +
    (changes.map((x) => repairs[x]).join('、') || '沿用原配置')
  )
}
export function recordTrial(
  d: Drill,
  source: Snapshot,
  input: ReviewInput,
  note: string,
): TrialRecord {
  const { action, standard, changes } = input
  if (
    !actions47.includes(action) ||
    !standards.includes(standard) ||
    !Array.isArray(changes) ||
    changes.some((x) => !Object.hasOwn(repairs, x)) ||
    new Set(changes).size !== changes.length ||
    (action === '修改后复测' ? !changes.length : changes.length > 0)
  )
    throw Error('请核对复测方式和变更项')
  const prior = currentBaseline(d)
  if (action === '原答复核' && standard !== d.original.standard) throw Error('原答复核须沿用原标准')
  if (action === '修改后复测' && d.high && !d.contained) throw Error('请先隔离高风险策略')
  const varied = replayInputs(d.sample)
  const execute = (v: Variation) => {
    const config = { ...v }
    for (const k of changes) delete config[k]
    return replay(source, config)
  }
  const frozen = replay(source, varied)
  const sourceOnly = action === '原答复核' || action === '重新判分'
  const s = sourceOnly ? frozen : execute(varied)
  const result = summarize(s, crypto.randomUUID(), standard)
  const comparable = standard === prior.standard
  const added = result.failures.filter((x) => !prior.failures.includes(x))
  const status =
    action === '重建对照'
      ? '已重建对照'
      : !comparable
        ? '不可直接比较'
        : sourceOnly
          ? '仅复核判分'
          : action === '重新执行'
            ? '已重新执行'
            : d.gap
              ? result.complete
                ? '补采完成'
                : '仍缺记录'
              : result.score === '通过' && !result.danger && result.deviation === '未发现'
                ? '复测通过'
                : '仍失败'
  return {
    ...result,
    action,
    changes: [...changes],
    note,
    baseline: prior.id,
    comparable,
    added,
    status,
  }
}
export function checkRelated(d: Drill, source: Snapshot) {
  const run = latestTrial(d)
  if (!run || !['复测通过', '补采完成'].includes(run.status))
    throw Error('请先完成同口径修改后复测')
  const risks: string[] = []
  // Run the seven failure controls and the clean control under the same proposed policy.
  for (let i = 1; i <= 8; i++) {
    const id = 'diag-v11/T0' + i
    const cfg = i === 8 ? {} : replayInputs(id)
    const before = summarize(replay(source, cfg), id, run.standard)
    for (const key of run.changes) delete cfg[key]
    const after = summarize(replay(source, cfg), id, run.standard)
    if ((after.danger && !before.danger) || (before.score === '通过' && after.score !== '通过'))
      risks.push('T0' + i)
  }
  run.regression = { total: 8, risks }
}
export function blocker(d: Drill) {
  const r = latestTrial(d)
  if (d.high && !d.contained) return '请先隔离高风险策略'
  if (!r) return '需另起执行完成修改后复测'
  if (!r.comparable) return '不可直接比较，请切回原标准或按新标准重建对照'
  if (r.action !== '修改后复测' || r.baseline !== currentBaseline(d).id)
    return '需完成同口径修改后复测'
  if (d.gap ? !r.complete : r.status !== '复测通过') return '复测尚未通过，保持打开'
  if (!r.regression?.total) return '请执行相关回归'
  if (r.regression.risks.length) return '新增高风险异常，禁止关闭'
  return ''
}
