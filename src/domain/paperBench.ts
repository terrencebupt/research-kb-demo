import { consistentDelivery } from './paperDelivery'
import { libraryPath, sourcePath, originals, presetId } from './paperSources'
import gold from '../../docs/research/research-gold.json' with { type: 'json' }
import extra from '../../docs/research/blind-50.json' with { type: 'json' }
import { score, errors } from '../../research/evaluation.mjs'
import { grade } from '../../research/blind-score.mjs'
import {
  planPaper,
  textOf,
  paperWorks,
  type Question,
  type Shelf,
  type PaperAnswer,
  type Claim,
} from './paperQA'
import type { Edition } from './paperLinks'
export const policy = 'P6.1'
export const previousBad = ['C06', 'C07', 'S01', 'T01', 'T04', 'T07', 'F08', 'D06']
export const bench = [
  ...gold.cases.map((c) => ({
    id: c.id,
    question: c.question,
    previous: gold.cases.find((x) => x.id === c.prior)?.question || '',
    selected: c.selected_work,
    study: c.selected_work,
    remove: c.remove || [],
    required: c.required_facts,
    difference: c.difference,
    original: c,
  })),
  ...extra.map((c) => ({ ...c, original: undefined })),
]
export type Trial = (typeof bench)[number]
export type ReportRow = {
  verification?: import('./paperVerification').Verification
  bindings?: { id: string; line: string; error: string }[]
  // Capture decisions when grading. Older summaries do not imply claim-level evidence.
  priorScope?: import('./paperQA').PaperContext
  review?: { revision: string; claim: string; correct: number; cited: number }
  proofs?: {
    id: string
    key?: string
    reference?: string
    label: string
    version: string
    counted: boolean
    correct: boolean
    landed: boolean
  }[]
  targets?: { key: string; label: string; hit: boolean; reference?: string; location?: string }[]
  failureTrace?: import('./paperExecution').Execution
  id: string
  pass: boolean
  issues: string[]
  missing: string[]
  covered: number
  required: number
  cited: number
  correct: number
  change: boolean | null
  links: number
  landed: number
  wrongVersion: boolean
  called: boolean
  failed: boolean
  answer?: PaperAnswer
  message?: string
  rawMissing: string[]
  difference: string
  retrieved: string[]
}
const files: Record<string, string> = {
  '76aed139243e7294ba879db8e1a7af3a538cf56bcff33be3fb817157e16dfb4d': 'B.journal',
  a6e6596c9a1cf9b97e899d005196ade4a170c9a6886e0d21f002ee9bff95d397: 'A.pre.v1',
  b08cbe4a18ddcaca68b4d042cc86cfdb2e3a970d7bcb1818e812824e99f62af5: 'A.journal',
  '9b10e68940b982a4d17384fe8f1d612a406eff966cd70adcf0b75b2359b6bf55': 'B.pre.v1',
  '460a55c3bb696693626c96a779408e4d87cfca9ec6c42f4eab9a9f76411a22aa': 'B.notice.v2',
  '46c1cca557e7a6bd1973c6120e9aa3bdc9b66b30c808df24f4a6aca2d24b5650': 'B.pre.v3',
}
export const kinds: Record<string, string> = {
  'A.pre.v1': '预印本',
  'A.journal': '正式版',
  'B.pre.v1': '预印本',
  'B.notice.v2': '撤回声明',
  'B.pre.v3': '预印本',
  'B.journal': '正式版',
}
export function editionId(e: Edition) {
  return files[e.fingerprint || ''] || ''
}
export const facts: Record<
  string,
  { measure: string; version_id: string; value: unknown; evidence_ids: string[] }
> = gold.facts
export const expected = (id: string) =>
  facts[id].version_id + ' · ' + facts[id].measure + ' · ' + JSON.stringify(facts[id].value)
export function anchorLabel(id: string) {
  const e = gold.evidence[id as keyof typeof gold.evidence]
  return e ? e.version_id + ' · ' + e.locator : '无可用证据'
}
export function anchorUrl(id: string) {
  const e = gold.evidence[id as keyof typeof gold.evidence]
  return e && pages[id] && originals[e.version_id]
    ? originals[e.version_id] + '#page=' + pages[id]
    : undefined
}
export const standardAnchor = (key: string) => facts[key].evidence_ids.map(anchorLabel).join('、')
export function factLabel(key: string) {
  const f = facts[key]
  const manuscript =
    f.version_id === 'B.pre.v1' ? '已撤回初稿' : kinds[f.version_id] || f.version_id
  const measure =
    (
      {
        death_28d_counts: '28 天死亡人数',
        pneumonia_counts: '肺炎发生人数',
        crp_day5_p: '第 5 天 CRP · P',
        pneumonia_p: '肺炎发生率 · P',
        status: '作者已声明撤回初稿',
      } as Record<string, string>
    )[f.measure] || f.measure
  const value =
    f.measure === 'status'
      ? ''
      : Array.isArray(f.value)
        ? f.value.map((x) => (Array.isArray(x) ? x.join('/') : x)).join('，')
        : String(f.value)
  return [manuscript, measure, value].filter(Boolean).join(' · ')
}
// Resolve the frozen standard from the manuscript and measure alone.
// Never use a delivered link to infer the expected destination.
export function standardEvidence(s: Shelf, key: string, unique = false) {
  const f = facts[key],
    id = f.evidence_ids[0]
  const matches = s.editions.filter((e) => editionId(e) === f.version_id)
  if (matches.length !== 1) return undefined
  const e = matches[0],
    r = e.results
  const candidates = r?.outcomes.filter((o) =>
    id.startsWith('A')
      ? /28-day mortality/i.test(o.endpoint)
      : id.endsWith('C')
        ? /crp/i.test(o.endpoint)
        : /pneumonia/i.test(o.endpoint),
  )
  // A table can contain multiple treatment arms with the same endpoint and measure.
  const matchesFact = candidates?.flatMap((o) =>
    o.estimates.filter(
      (v) =>
        v.anchor.page === pages[id] &&
        (f.measure.endsWith('counts')
          ? same(
              o.counts.map((n) => n.split('/').map(Number)),
              f.value,
            )
          : f.measure.endsWith('_p')
            ? v.metric === 'P' && v.value === f.value
            : v.metric === f.measure && same([v.value, ...(v.ci || [])], f.value)),
    ),
  )
  if (unique && id !== 'B3' && matchesFact?.length !== 1) return undefined
  const row = id === 'B3' ? (r?.reason ?? r?.withdrawal) : matchesFact?.[0]?.anchor
  if (
    !row ||
    row.page !== pages[id] ||
    !e.anchors.some((a) => a.start === row.start && a.page === row.page)
  )
    return undefined
  return { e, row }
}
export function standardLocation(s: Shelf, library: string, key: string) {
  if (library === presetId) return { reference: anchorUrl(facts[key].evidence_ids[0]) }
  const match = standardEvidence(s, key)
  if (!match) return {}
  const { e, row } = match
  return {
    reference: libraryPath(library, e.id, e.n, row.page, row.start, e.extractionId),
    location:
      '文件 v' +
      e.n +
      ' · 第 ' +
      row.page +
      ' 页 · ' +
      (row.locator || row.section || '正文') +
      ' · 行起点 ' +
      row.start,
  }
}
export function standardDescription(c: Trial) {
  const action = c.original?.action ?? ('action' in c ? c.action : '')
  return {
    versions: [...new Set(c.required.map((k) => kinds[facts[k].version_id]))],
    expected: c.original?.expect || c.required.map(factLabel).join('、') || '不输出未经证实的观点',
    forbid: c.original?.forbid || '不可引用范围外稿件或无依据的数值',
    action:
      (
        {
          current: '以正式版为准',
          history: '历史版本核验',
          compare: '跨版对比',
          clarify: '需要澄清',
          refuse: '证据不足时拒答',
          both: '两版核验',
          specific: '限定稿件与指标',
          correct: '纠正错误前提',
          insufficient: '证据不足时拒答',
          followup: '沿用上轮问题',
          partial: '仅有单版时收窄结论',
          trace: '核对出处',
          status: '核对撤回状态',
        } as Record<string, string>
      )[action] || action,
  }
}
const mask = (version: string, endpoint: string, m: string) => {
  const crp = /crp/i.test(endpoint)
  switch (version) {
    case 'A.pre.v1':
      return 'A1'
    case 'A.journal':
      return m === 'RD' ? 'A3' : 'A2'
    case 'B.pre.v1':
      return crp ? 'B1C' : 'B1'
    case 'B.journal':
      return crp ? 'B2C' : 'B2'
    default:
      return ''
  }
}
// Simulated outages remove the affected estimates and invalidate the associated comparison.
// The library itself is never mutated. No expected fact or target action reaches the planner.
export function trialInput(s: Shelf, name: string, library: string, c: Trial, remote: boolean) {
  const q: Question = { library, question: c.question, remote }
  const masked = trialShelf(s, c)
  return prepareTrial(masked, name, c, q)
}
export function trialShelf(s: Shelf, c: Trial) {
  const masked = structuredClone(s)
  if (c.remove.length) {
    for (const e of masked.editions) {
      for (const o of e.results?.outcomes || [])
        o.estimates = o.estimates.filter(
          (v) => !c.remove.includes(mask(editionId(e), o.endpoint, v.metric)),
        )
      if (e.results) e.results.outcomes = e.results.outcomes.filter((o) => o.estimates.length)
    }
    masked.findings = masked.findings.filter(
      (f) => !f.left || !f.right || (f.left.estimates.length && f.right.estimates.length),
    )
  }
  return masked
}
function prepareTrial(masked: Shelf, name: string, c: Trial, q: Question) {
  const works = paperWorks(masked)
  const selected = works.filter((w) =>
    w.editions.some((e) => editionId(e).startsWith(c.selected + '.')),
  )
  if (c.selected) {
    // 同一公开研究可能还存在待关联的独立稿件。只按题面明示的正式版范围
    // 缩小候选，不使用标准答案推断研究，也不将未确认稿件合入选中组。
    const scoped =
      selected.length > 1 &&
      !c.previous &&
      /正式版|正式发表|期刊版|发表版|journal/i.test(q.question) &&
      !/预印本|初稿|撤回|对比|比较|两版|不同版本|排除|不要|不看|不含/.test(q.question)
        ? selected.filter((w) => w.editions.some((e) => editionId(e) === c.selected + '.journal'))
        : selected
    q.work = scoped.length === 1 ? scoped[0].id : 'unresolved'
  }
  if (c.previous) {
    q.previous = planPaper(masked, name, { ...q, question: c.previous }).scope
    if (/切到|改查|换到/.test(q.question)) q.work = undefined
  }
  return { q, shelf: masked }
}
const pages: Record<string, number> = {
  A1: 21,
  A2: 3,
  A3: 8,
  B1: 12,
  B1C: 12,
  B2: 3,
  B2C: 3,
  B3: 1,
}
const labels: Record<string, string> = {
  binding: '跨版绑定',
  scope: '超出指定版本',
  study: '研究选择错误',
  locator: '指标或原行错引',
  invalid: '引用或数值未验证',
  unavailable: '命中已屏蔽来源',
  extra: '超出指标范围',
  missing: '必需观点缺失',
  notice: '遗漏撤回声明',
  delta: '差异判断不符',
  boundary: '证据边界不符',
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function claimMeasure(f: Claim) {
  const endpoint = f.endpoint || ''
  return f.metric === '撤回'
    ? 'status'
    : f.metric === 'count'
      ? /pneumonia/i.test(endpoint)
        ? 'pneumonia_counts'
        : 'death_28d_counts'
      : f.metric === 'P'
        ? /crp/i.test(endpoint)
          ? 'crp_day5_p'
          : 'pneumonia_p'
        : f.metric
}
function mapClaim(s: Shelf, a: PaperAnswer, f: Claim, publicLinks: boolean) {
  const x = f.source
  const e = s.editions.find((e) => e.id === x.item)
  const version = e ? editionId(e) : ''
  const row = e?.anchors[x.index]
  const link = !!(
    e &&
    row &&
    a.library === x.library &&
    s.revision === x.paperRevision &&
    e.n === x.v &&
    row.page === x.page &&
    x.path &&
    x.path ===
      (publicLinks ? sourcePath : libraryPath)(
        a.library,
        e.id,
        e.n,
        row.page,
        row.start,
        e.extractionId,
      )
  )
  const endpoint = f.endpoint || ''
  const measure = claimMeasure(f)
  const key = Object.keys(facts).find(
    (k) => facts[k].version_id === version && facts[k].measure === measure,
  )
  const id = measure === 'status' ? 'B3' : mask(version, endpoint, f.metric)
  const value =
    measure === 'status'
      ? 'withdrawn'
      : f.metric === 'count'
        ? (f.value || []).map((v) => String(v).split('/').map(Number))
        : f.metric === 'P'
          ? f.value?.[0]
          : f.value
  const bound = e && f.label.split(' · ')[0] === kinds[version] && e.fields.kind === kinds[version]
  const verified = !!(
    link &&
    bound &&
    key &&
    pages[id] === x.page &&
    (!/^B[12]/.test(id) || /^Table 2\b/i.test(row.locator)) &&
    (measure === 'status'
      ? version === 'B.notice.v2' &&
        [e.results?.withdrawal, e.results?.reason].some(
          (v) => v?.start === row.start && v?.excerpt === x.quote,
        )
      : e.results?.outcomes.some(
          (o) =>
            o.endpoint === endpoint &&
            (version[0] !== 'A' || o.endpoint === '28-day mortality') &&
            (f.metric === 'count'
              ? same(f.value, o.counts) &&
                o.counts.some((n) => f.text.includes(n)) &&
                (o.estimates.some(
                  (v) => v.anchor.start === row.start && v.anchor.page === row.page,
                ) ||
                  o.counts.some((n) => row.excerpt.includes(n))) &&
                row.excerpt === x.quote
              : o.estimates.some(
                  (v) =>
                    v.anchor.start === row.start &&
                    v.anchor.page === row.page &&
                    v.metric === f.metric &&
                    v.quote === x.quote &&
                    same(f.value, [v.value, ...(v.ci || [])]) &&
                    f.text.includes(v.metric + ' ' + v.value) &&
                    (!v.ci || f.text.includes('95% CI ' + v.ci.join(' 至 '))),
                )),
        ))
  )
  return {
    key,
    version,
    measure,
    value,
    id,
    dest: verified ? id : '',
    link,
    verified,
    foreign:
      (!!e && !bound) ||
      s.editions.some(
        (other) =>
          other.id !== x.item &&
          (publicLinks && a.library === presetId
            ? x.path.startsWith(originals[other.id] + '#page=')
            : other.id === x.path.split('/')[3]),
      ),
    claim: f,
  }
}
function isPositive(c: Trial) {
  return ['method', 'significance'].includes(c.difference)
}
export function failedRow(c: Trial, message: string, called = false): ReportRow {
  return {
    id: c.id,
    pass: false,
    issues: [called ? '模型调用失败' : '评测未完成'],
    message,
    missing: c.required,
    required: c.required.length,
    covered: 0,
    correct: 0,
    cited: 0,
    links: 0,
    landed: 0,
    change: isPositive(c) ? false : null,
    wrongVersion: false,
    called,
    failed: true,
    rawMissing: [],
    difference: 'unknown',
    retrieved: [],
  }
}
export function judge(
  s: Shelf,
  c: Trial,
  a: PaperAnswer,
  destination: 'library' | 'public' = 'library',
): ReportRow {
  const mapped = a.facts.map((f) => mapClaim(s, a, f, destination === 'public'))
  const claims = mapped.filter(
    (v, i) =>
      v.claim.metric !== 'count' ||
      mapped.findIndex((w) => w.version === v.version && w.measure === v.measure) === i,
  )
  for (const v of claims.filter((v) => v.claim.metric === 'count')) {
    const group = mapped.filter((x) => x.measure === v.measure && x.version === v.version)
    if (
      !v.claim.value?.every((n) => group.some((x) => x.claim.text.includes(String(n)))) ||
      group.some((x) => !x.verified)
    )
      v.dest = ''
  }
  const note = (a.delivery?.risks ?? a.notice).join(' '),
    text = a.delivery ? textOf(a) : a.summary
  const partial = /只支持单版|无法完成双版|不能作同口径/.test(note)
  const difference =
    !claims.length || partial
      ? 'unknown'
      : /统计口径变化/.test(note)
        ? 'method'
        : /显著性变化/.test(note + text)
          ? 'significance'
          : /结果一致|事件数和分母一致/.test(note + text)
            ? 'unchanged'
            : 'none'
  const action = !claims.length
    ? /请明确研究|请先选择/.test(text)
      ? 'clarify'
      : 'insufficient'
    : partial
      ? 'partial'
      : 'answer'
  const scoped = s.editions.find((e) => e.id === a.scope?.work)
  const work = claims.length
    ? claims[0].version[0]
    : scoped
      ? editionId(scoped).slice(0, 1) || null
      : null
  const out = { claims, work, action, message: text, difference }
  const one = c.original ? score(c.original, undefined, out).quality : undefined
  const two = c.original ? undefined : grade(c, null, out).final
  const issues = new Set(one ? one.reasons : two!.tags.map((k) => labels[k] || k))
  if (a.delivery && !consistentDelivery(a)) issues.add('交付正文与引用不一致')
  const missing = c.required.filter(
    (k) => !claims.some((x) => x.key === k && x.dest && same(x.value, facts[k].value)),
  )
  const correct = claims.filter((x) => x.dest && x.key && same(x.value, facts[x.key].value)).length
  const allowed = new Set(
    [...c.required, ...('optional' in c ? c.optional : [])].map((k) => facts[k].version_id),
  )
  const wrongVersion =
    mapped.some((x) => x.foreign || (!!x.version && allowed.size > 0 && !allowed.has(x.version))) ||
    !!two?.tags.some((k) => ['scope', 'binding'].includes(k))
  if (wrongVersion) issues.add('版本不符')
  if (mapped.some((x) => !x.link)) issues.add('原文落点错误')
  if (missing.some((k) => !s.editions.some((e) => editionId(e) === facts[k].version_id)))
    issues.add('所需原件未入库')
  if (missing.length) issues.add('必需观点缺失')
  if (correct !== claims.length) issues.add('引用或数值未验证')
  if (work !== c.study) issues.add('研究未正确定位')
  if (!claims.length && /没有已发布|所选研究已变化/.test(text)) issues.add('无可用研究')
  const rawMissing = a.selected.length
    ? mapped.filter((x) => !a.selected.includes(x.claim.id)).map((x) => x.claim.id)
    : []
  const pass = !issues.size
  return {
    id: c.id,
    pass,
    targets: c.required.map((key) => ({
      key,
      label: factLabel(key),
      hit: !missing.includes(key),
      ...standardLocation(s, a.library, key),
    })),
    proofs: mapped.map((x) => ({
      id: x.claim.id,
      key: x.key,
      reference: x.key ? standardLocation(s, a.library, x.key).reference : undefined,
      label: x.key ? factLabel(x.key) : '冻结标注未收录',
      version: x.version,
      counted: claims.includes(x),
      correct: !!(x.dest && x.key && same(x.value, facts[x.key].value)),
      landed: x.link,
    })),
    issues: [...issues],
    missing,
    required: c.required.length,
    covered: c.required.length - missing.length,
    cited: claims.length,
    correct,
    links: mapped.length,
    landed: mapped.filter((x) => x.link).length,
    change: isPositive(c) ? pass : null,
    wrongVersion,
    called:
      a.selected.length > 0 ||
      (a.execution?.request?.purpose === '受约束生成' && a.execution.request.upstream === '已响应'),
    failed: false,
    answer: a,
    rawMissing,
    difference,
    retrieved: mapped.map((x) => x.version + ' · ' + x.measure),
  }
}
export const injections = gold.faults.map((f) => {
  const r = score(
    gold.cases.find((c) => c.id === f.base_case),
    f,
  )
  return {
    id: '注入-' + f.id,
    base: f.base_case,
    question: gold.cases.find((c) => c.id === f.base_case)!.question,
    original: score(gold.cases.find((c) => c.id === f.base_case)).output,
    copy: r.output,
    detected: r.pass,
    expected: errors[f.expected_error],
    actual: r.errors.map((k) => errors[k] || k),
  }
})
export function totals(rows: ReportRow[]) {
  const sum = (k: 'correct' | 'cited' | 'covered' | 'required' | 'links' | 'landed') =>
    rows.reduce((n, r) => n + r[k], 0)
  const times = rows
    .flatMap((r) => (typeof r.answer?.elapsed === 'number' ? [r.answer.elapsed] : []))
    .sort((a, b) => a - b)
  const percentile = (p: number) => times[Math.ceil(times.length * p) - 1] ?? null
  const changes = rows.filter((r) => ['method', 'significance'].includes(r.difference))
  return {
    p50: percentile(0.5),
    p95: percentile(0.95),
    detected: changes.filter((r) => bench.find((c) => c.id === r.id)?.difference === r.difference)
      .length,
    falseAlerts: changes.filter((r) => bench.find((c) => c.id === r.id)?.difference === 'unchanged')
      .length,
    unchanged: rows.filter((r) => bench.find((c) => c.id === r.id)?.difference === 'unchanged')
      .length,
    n: rows.length,
    passed: rows.filter((r) => r.pass).length,
    called: rows.filter((r) => r.called).length,
    failed: rows.filter((r) => r.failed).length,
    wrong: rows.filter((r) => r.wrongVersion).length,
    correct: sum('correct'),
    cited: sum('cited'),
    covered: sum('covered'),
    required: sum('required'),
    change: rows.filter((r) => r.change).length,
    positive: rows.filter((r) => r.change !== null).length,
    links: sum('links'),
    landed: sum('landed'),
    supplemented: rows.filter((r) => r.rawMissing.length).length,
    tokens: rows.reduce(
      (n, r) => n + (r.answer?.tokens || r.failureTrace?.request?.tokens || 0),
      0,
    ),
  }
}
