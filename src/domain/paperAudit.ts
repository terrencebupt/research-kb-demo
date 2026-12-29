import { describe, significant } from './paperClaims'
import { evidenceRow } from './paperEvidence'
import { sourcePath, originals, presetId } from './paperSources'
import { versionName } from './paperReview'
import type { Claim, PaperAnswer, PaperContext, Shelf } from './paperQA'
import type { ReportRow } from './paperBench'

export type Prompt = { question: string; work?: string; previous?: PaperContext }
export type Sample = Prompt & {
  answer?: PaperAnswer
  row?: ReportRow
  batch?: string
  remote?: boolean
}
export const faults = ['原始回答', '跨版错引', '页码错误', '遗漏撤回声明'] as const
export type Fault = (typeof faults)[number]
export function alternative(s: Shelf, a: PaperAnswer) {
  const kind = (f: Claim) => s.editions.find((e) => e.id === f.source.item)?.fields.kind
  const primary = a.facts.find((f) => f.endpoint && kind(f) === '正式版')
  const other = a.facts.find(
    (f) => primary && f.endpoint === primary.endpoint && kind(f) === '预印本',
  )
  if (primary && other) return { primary, other }
}
// Mutate only a copy of the citation, never the answer, source records or frozen labels.
export function simulate(s: Shelf, a: PaperAnswer, fault: Fault) {
  const swap = alternative(s, a)
  if (fault === '跨版错引' && !swap) throw Error('需要同一终点的两版引用')
  const facts = a.facts
    .filter((f) => fault !== '遗漏撤回声明' || f.metric !== '撤回')
    .map((f, i) => {
      if (fault === '跨版错引' && swap && f === swap.primary)
        return { ...f, source: { ...swap.other.source } }
      if (fault === '页码错误' && i === 0)
        return { ...f, source: { ...f.source, page: f.source.page + 1 } }
      return f
    })
  return { ...a, facts }
}
export function auditClaim(s: Shelf, a: PaperAnswer, f: Claim) {
  const x = f.source
  const e = s.editions.find((e) => e.id === x.item)
  const row = e?.anchors[x.index]
  const label = f.label.split(' · ')[0]
  const target = s.editions.find((t) =>
    a.library === presetId
      ? originals[t.id] && x.path.startsWith(originals[t.id] + '#page=')
      : x.path.startsWith('/knowledge/' + a.library + '/' + t.id + '/preview?'),
  )
  const actual = e ? versionName(target || e) + ' · 第 ' + x.page + ' 页' : '无可用原件'
  let error = ''
  if (
    !e ||
    !row ||
    x.library !== a.library ||
    s.revision !== a.revision ||
    x.paperRevision !== s.revision
  )
    error = '引用失效'
  else if (e.n !== x.v || e.fields.kind !== label || (target && target.id !== e.id))
    error = '跨版错引'
  else if (
    x.page !== row.page ||
    !x.path ||
    x.path !== sourcePath(a.library, e.id, e.n, row.page, row.start, e.extractionId)
  )
    error = '页码或链接错误'
  else if (!evidenceRow(e, f, s.revision)) error = '指标、数值或原文不符'
  if (!error && f.metric !== '撤回') {
    if (f.metric === 'count') {
      if (!f.value?.some((v) => f.text.includes(String(v)))) error = '事件数与原文不符'
    } else {
      const v = e?.results?.outcomes
        .filter((o) => o.endpoint === f.endpoint)
        .flatMap((o) => o.estimates)
        .find(
          (est) =>
            est.metric === f.metric &&
            est.anchor.page === row?.page &&
            est.anchor.start === row?.start,
        )
      if (!v || !f.text.includes(describe(v)) || f.significant !== significant(v))
        error = '指标、数值或原文不符'
    }
  }
  return { id: f.id, actual, error }
}
export function diagnose(s: Shelf, sample: Sample, fault: Fault) {
  const a = sample.answer ? simulate(s, sample.answer, fault) : undefined
  const checks = a?.facts.map((f) => auditClaim(s, a, f)) || []
  const issues = new Set(checks.flatMap((r) => (r.error ? [r.error] : [])))
  const withdrawn = a?.facts.some((f) =>
    s.editions.some(
      (e) => e.id === f.source.item && e.fields.kind === '预印本' && e.results?.withdrawal,
    ),
  )
  if (withdrawn && !a?.facts.some((f) => f.metric === '撤回')) issues.add('缺少撤回依据')
  const r = sample.row
  if (r && !r.pass) for (const issue of r.issues) issues.add(issue)
  if (!r && !checks.length) issues.add('无引用可核验')
  return {
    checks,
    issues: [...issues],
    ok: !issues.size && !!a,
    wrong: !!r?.wrongVersion || issues.has('跨版错引'),
    total: checks.length,
    valid: checks.filter((x) => !x.error).length,
  }
}
export type Diagnosis = ReturnType<typeof diagnose>
export const causes = [
  '版本绑定',
  '原文定位',
  '撤回提示',
  '标注争议',
  '模型调用',
  '证据覆盖',
  '其他',
] as const
export type Cause = (typeof causes)[number]
export function suggest(d: Diagnosis, row?: ReportRow): [Cause, string] {
  if (d.ok) return ['其他', '请人工复核回答中的结论表述。']
  if (d.wrong) return ['版本绑定', '按声明稿别重新绑定同一版本的原文，检查指标、文件和页码。']
  if (d.issues.includes('页码或链接错误'))
    return ['原文定位', '从原始锚点重新生成页码与链接，核对所在行。']
  if (d.issues.includes('缺少撤回依据'))
    return ['撤回提示', '恢复独立的撤回声明引用，核实撤回范围。']
  if (row?.failed) return ['模型调用', '核对模型服务及权限后按原模式复测。']
  if (
    row?.id === 'A01' &&
    row.answer?.facts.some((f) => f.metric === 'aRR') &&
    d.valid === d.total &&
    row.correct < row.cited
  )
    return ['标注争议', 'aRR 可回到预印本第 21 页，但不在冻结标注内。提交标注复核，保留原始扣分。']
  if (!d.total) return ['证据覆盖', '没有可核验的引用，需人工判断是否应澄清或拒答。']
  return ['证据覆盖', '核对缺失观点、研究终点及可用版本，无法判断时保留人工复核。']
}

export type Stage = '待处理' | '待复测' | '复测未通过' | '已关闭'
type Event = { time: number; stage: Stage; note: string; result?: Diagnosis }
export type Ticket = {
  answerId?: string
  executionId?: string
  publicRow?: ReportRow
  id: string
  input: Prompt
  trial?: string
  batch?: string
  remote: boolean
  fault: Fault
  cause: Cause
  note: string
  before: Diagnosis
  events: Event[]
}
export const stage = (t: Ticket) => t.events.at(-1)!.stage
export function identify(t: Pick<Ticket, 'input' | 'trial' | 'batch' | 'fault'>) {
  const { question, previous, work } = t.input
  return JSON.stringify([question, previous, work, t.trial, t.batch, t.fault])
}
export function createTicket(
  sample: Sample,
  fault: Fault,
  cause: Cause,
  note: string,
  before: Diagnosis,
): Ticket {
  const { question, work, previous } = sample
  if (!note.trim() || note.length > 500 || !causes.includes(cause))
    throw Error('请填写有效的问题描述')
  return {
    id: crypto.randomUUID(),
    input: { question, work, previous: previous ? { ...previous } : undefined },
    answerId: sample.answer?.execution?.answerId,
    executionId: sample.answer?.execution?.id,
    publicRow: sample.row && !sample.batch ? JSON.parse(JSON.stringify(sample.row)) : undefined,
    trial: sample.row?.id,
    batch: sample.batch,
    remote: !!sample.remote,
    fault,
    cause,
    note: note.trim(),
    before,
    events: [{ time: Date.now(), stage: '待处理', note: '登记问题' }],
  }
}
export function advance(
  t: Ticket,
  action: '处理' | '重开' | '复测' | '人工确认',
  note: string,
  result?: Diagnosis,
): Ticket {
  const from = stage(t)
  const time = Date.now()
  let event: Event
  if (
    action === '处理' &&
    (from === '待处理' || from === '复测未通过') &&
    note.trim() &&
    note.length <= 500
  )
    event = { time, stage: '待复测', note: note.trim() }
  else if (
    action === '人工确认' &&
    from === '复测未通过' &&
    !t.trial &&
    (t.events.at(-1)?.result?.ok || t.events.at(-1)?.result?.total === 0) &&
    note.trim() &&
    note.length <= 500
  )
    event = { time, stage: '已关闭', note: '人工确认 · ' + note.trim() }
  else if (action === '重开' && from === '已关闭')
    event = { time, stage: '待处理', note: '重新打开' }
  else if (action === '复测' && from === '待复测' && result) {
    // Free-form questions have no ground truth. A clean citation audit alone cannot
    // resolve an unrelated subjective complaint or a previously unanswered question.
    const confirmed =
      result.ok && (t.trial || t.fault !== '原始回答' || (!t.before.ok && t.before.total > 0))
    event = {
      time,
      stage: confirmed ? '已关闭' : '复测未通过',
      note: confirmed ? '原条件复测通过' : result.ok ? '仍需人工核实回答质量' : '复测仍有问题',
      result,
    }
  } else throw Error('请检查状态和处理说明')
  return { ...t, events: [...t.events, event] }
}
