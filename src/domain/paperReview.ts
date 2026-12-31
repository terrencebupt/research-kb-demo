import { evidenceRow } from './paperEvidence'
import { groupStudies, type Edition } from './paperLinks'
import { compareOutcomes } from './paperConflicts'
import type { Claim, PaperAnswer, Shelf } from './paperQA'
import type { Outcome } from './paperClaims'

export const endpointName = (s: string) =>
  s
    .replace(/^(\d+)-day mortality$/i, '$1 天死亡率')
    .replace(/^pneumonia$/i, '肺炎发生率')
    .replace(/^CRP >10mg\/L on Day 5$/i, '第 5 天 CRP >10 mg/L')
export function versionName(e: Edition) {
  if (e.fields.kind !== '预印本') return e.fields.kind
  const tag = e.name.match(/[-_.](v\d+)\.pdf$/i)?.[1]
  return '预印本' + (tag ? ' ' + tag : '')
}
export function statistic(f: Claim) {
  const v = f.value
  if (f.metric === 'count') return v?.join(' vs ') ?? ''
  return v?.length
    ? f.metric + ' ' + v[0] + (v.length === 3 ? '（95% CI ' + v[1] + ' 至 ' + v[2] + '）' : '')
    : f.metric
}

function column(e: Edition, o: Outcome, facts: Claim[]) {
  const claims = facts.filter((f) => f.source.item === e.id && f.endpoint === o.endpoint)
  const estimates = o.estimates.filter((v) =>
    claims.some(
      (f) =>
        f.metric === v.metric &&
        f.source.page === v.anchor.page &&
        e.anchors[f.source.index]?.start === v.anchor.start,
    ),
  )
  return { edition: e, claims, outcome: { ...o, estimates } }
}
// Never add a second paper or unrelated endpoint just because the library has it.
function compare(shelf: Shelf, a: PaperAnswer) {
  const studies = a.facts.filter((f) => f.endpoint)
  const items = new Set(studies.map((f) => f.source.item))
  if (
    items.size !== 2 ||
    a.basis?.ignored ||
    a.basis?.partial ||
    new Set(studies.map((f) => f.endpoint)).size !== 1
  )
    return
  const candidates = shelf.findings.filter(
    (f) =>
      f.left &&
      f.right &&
      f.papers.length === 2 &&
      f.papers.every((e) => items.has(e.id)) &&
      f.endpoint === studies[0].endpoint,
  )
  if (candidates.length !== 1) return
  const f = candidates[0]
  if (f.status === '已忽略') return
  const [l, r] = f.papers
  const relation = groupStudies(shelf.editions, shelf.history).relation(l, r)
  if (
    !relation.linked ||
    a.revision !== shelf.revision ||
    studies.some((c) => !evidenceRow(c.source.item === l.id ? l : r, c, shelf.revision))
  )
    return
  const left = column(l, f.left!, studies),
    right = column(r, f.right!, studies)
  if (!left.claims.length || !right.claims.length) return
  const base = {
    columns: [left, right].sort(
      (a, b) =>
        Number(b.edition.fields.kind === '正式版') - Number(a.edition.fields.kind === '正式版'),
    ),
    endpoint: endpointName(f.endpoint),
    relation: relation.label,
    status: f.status,
  }
  if (f.status === '证据不足' || f.category === '证据不足')
    return {
      ...base,
      category: '证据不足',
      reason: '两份记录尚不能可靠对齐，仅展示已有证据，不判断变化方向。',
    }
  if (studies.every((c) => c.metric === 'count')) {
    const equal = left.outcome.counts.join() === right.outcome.counts.join()
    return {
      ...base,
      category: equal ? '事件数一致' : '事件数变化',
      reason: '此处只核对两组的事件数和分母，不能由此推断效应量的显著性。',
    }
  }
  if (!left.outcome.estimates.length || !right.outcome.estimates.length) return
  const scoped = (col: typeof left) => ({
    ...col.edition,
    results: { ...col.edition.results, outcomes: [col.outcome] },
  })
  const [d] = compareOutcomes(scoped(left), scoped(right))
  return { ...base, category: d.category, reason: d.reason }
}

export function reviewAnswer(shelf: Shelf, a: PaperAnswer) {
  const pair = compare(shelf, a)
  const cards = a.facts.map((f) => ({ f, e: shelf.editions.find((e) => e.id === f.source.item) }))
  const withdrawal = cards.find((x) => x.f.metric === '撤回')?.f
  const old = cards.some((x) => x.e?.fields.kind === '预印本' && x.e.results?.withdrawal)
  const current = cards.some((x) => x.e?.fields.kind === '正式版')
  const correction = !!a.basis?.correction
  const boundary = a.basis?.partial || pair?.category === '证据不足'
  const same = pair?.category === '结果一致' || pair?.category === '事件数一致'
  const heading = correction
    ? '引用版本有误'
    : boundary
      ? '证据不足'
      : pair?.category || (old ? '预印本已撤回' : withdrawal ? '撤回声明' : '')
  const tone = correction
    ? 'risk'
    : boundary
      ? 'neutral'
      : same
        ? 'same'
        : pair?.category === '统计口径变化'
          ? 'method'
          : old || withdrawal || pair
            ? 'risk'
            : 'neutral'
  const why: string[] = []
  if (a.basis?.endpointSwitch)
    why.push('沿用上轮研究，切换到 CRP 终点。分别核对时间、阈值和各稿的对应行。')
  if (a.basis?.inherited) why.push('沿用上轮研究与终点，再根据本次问题选择版本或指标。')
  if (a.basis?.numeric) why.push('按问题中的数值查找原始统计行，再核对版本和指标。')
  if (a.basis?.range && a.basis.range !== '当前可用证据')
    why.push('核验范围为「' + a.basis.range + '」。')
  if (!a.facts.length) why.push('没有可用于这次回答的原文证据，未生成引用或双版结论。')
  else {
    if (correction) why.push('给定数值与指定版本的统计行不符，按实际出处纠正归属。')
    if (a.basis?.ignored) why.push('该项差异已由核验人员标记为误报，本轮不采用这条告警。')
    if (pair) why.push('两个版本通过' + pair.relation + '归入同一研究，按终点、组别及分母核对。')
    else if (boundary) why.push('缺少同一指标的可比证据，无法判断版本间的变化。')
    else if (!current && old)
      why.push('按历史稿追溯数字，撤回声明仅支持稿件状态，不能代替统计结果。')
    else if (current && !correction)
      why.push('当前结果取自正式发表的论文，仅使用与所问指标对应的证据。')
    if (pair && current && old)
      why.push('以正式发表的结果回答当前问题，已撤回稿仅用于解释早期说法的出处。')
    if (a.facts.some((f) => f.metric === 'P'))
      why.push('按 P < 0.05 判断统计显著性。未达显著不等于证明无效。')
    if (a.facts.some((f) => f.value?.length === 3))
      why.push('核对 95% 置信区间。比值指标以 1 为无效值，风险差以 0 为无效值。')
    if (withdrawal) why.push('撤回信息由 ' + withdrawal.id + ' 支持，不能推及其他修订稿或正式版。')
  }
  return { pair, heading, tone, why, withdrawal, old, correction }
}
