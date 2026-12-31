import { diagnose, nodeName, type Diagnosis, type Ruling } from './diagnosis'
import { facts } from './paperBench'
import { defaultStep } from './traceProjection'
import { details, points, type Item } from './evaluationReport'
import type { Snapshot } from './retrievalTrace'
import type { TraceRead } from '../application/readRetrieval'

export const definitions51 = {
  原始召回:
    '应有主证且可判的题中，N04 命中至少一条合格主证的题数。未要求主证的题排除，候选不足记未知。',
  筛选保留: '已召回的题中，N07 仍有同一主证的题数。',
  上下文送达: '已保留的题中，N08 实际送入上下文的题数。',
  观点支持: '需核验的已答观点中，内容得到支持且稿件归属正确的观点数。缺引记未支持。',
  实际落点: '已检查的链接中，指向预期原文位置的链接数。缺引排除，公开 PDF 只核到页。',
  可定位率:
    '未通过或执行失败的题中，有明确首个偏差的题数。标注争议、记录不足不记定位成功。未经独立盲验，不能视为定位准确率。',
  记录缺口: '已执行的题中，未采集、截断或缺少诊断所需记录的题数。权限受限记未知。',
  人工改判: '已人工复核的题中，任一分支最新结论与自动诊断不同的题数。只看诊断复核，不改原判。',
}
export type Indicator = keyof typeof definitions51
export const dimensions = ['首个偏差', '适用稿别', '论文版本', '责任模块', '失败类型'] as const
export type Dimension51 = (typeof dimensions)[number]
export const buckets = ['分子', '未命中', '未知', '排除'] as const
type Bucket = (typeof buckets)[number]
type Unit = { id: string; step: number; label: string; bucket: Bucket }
type Cluster = { id: string; step: number; label: string; group: string }
export type Analysis = {
  id: string
  metrics: Record<Indicator, Unit[]>
  groups: Record<Dimension51, Cluster[]>
}
type Input = { id: string; status: string; sample?: Snapshot; item?: Item; read: TraceRead }
function changed(r: Ruling, d: Diagnosis) {
  const b = d.findings[r.branch]
  const prior =
    b?.kind === '记录不足' || b?.kind === '标注争议'
      ? b.kind
      : b?.first
        ? nodeName(b.first)
        : d.status === '正常'
          ? '无异常'
          : d.status
  return r.decision !== '接受建议' && r.decision !== prior
}
export function summarize({ id, item, status, read, sample }: Input): Analysis {
  const denied = read.state === '无权查看'
  const s = denied ? undefined : (sample ?? ('detail' in read ? read.detail : undefined))
  const a = 'assessment' in read ? read.assessment : undefined
  const d = s ? (sample ? diagnose(s) : (a?.diagnosis ?? diagnose(s))) : undefined
  const g = s?.generation,
    grade = g?.grade
  const findings = d?.findings.filter((f) => f.kind !== '已纠正') ?? []
  const first = defaultStep(d)
  const evidence = item && !sample ? details(item) : undefined
  const failed = ['未通过', '失败'].includes(status)
  const gap = !s || !!s.truncated || !grade || findings.some((f) => f.kind === '记录不足')
  const metrics = {} as Analysis['metrics'],
    groups = {} as Analysis['groups']
  function add(k: Indicator, step: number, bucket: Bucket, label: string) {
    ;(metrics[k] ??= []).push({ id, step, bucket, label })
  }
  const result = (v: boolean | undefined): Bucket =>
    v === undefined ? '未知' : v ? '分子' : '未命中'
  const missing = denied ? '无权查看' : s?.truncated ? '快照截断' : !s ? read.state : '缺少可判记录'
  const deps = grade?.dependencies
  const primary = deps?.filter((x) => x.primary)
  const stages = ['原始主证命中', '筛选保留', '上下文送达']
  const indicators = ['原始召回', '筛选保留', '上下文送达'] as const
  // Carry the same required evidence across stages. A different matched fact cannot fill a loss.
  let candidates = primary ?? []
  let uncertain = !!deps?.some((x) => x.primary === undefined)
  let blocked: Bucket | undefined
  if (!sample && !denied && item?.question.trial?.required.length === 0) blocked = '排除'
  else if (!grade || !deps?.length || s?.truncated) blocked = '未知'
  else if (!primary?.length && !uncertain) blocked = '排除'
  for (const [i, k] of indicators.entries()) {
    const n = [4, 7, 8][i]
    if (blocked) {
      add(
        k,
        n,
        blocked,
        blocked === '未知'
          ? i
            ? '上游不可判'
            : missing
          : !primary?.length
            ? '无正式版主证要求'
            : '上游未命中',
      )
      continue
    }
    const matched = candidates.filter((p) => {
      const x = grade?.assertions.find((v) => v.name === stages[i] && v.expected === p.name)
      if (!x?.denominator || s?.nodes[n - 1]?.state !== '完成') {
        uncertain = true
        return false
      }
      return x.verdict === '通过'
    })
    const hit = matched.length > 0
    add(
      k,
      n,
      result(hit || (!uncertain ? false : undefined)),
      hit ? matched.map((p) => p.name).join('、') : uncertain ? '主证断言不足' : '未命中合格主证',
    )
    if (!hit) blocked = uncertain ? '未知' : '排除'
    candidates = matched
  }
  for (const k of ['观点支持', '实际落点'] as const) {
    const links = k === '实际落点',
      n = links ? 12 : 11
    if (sample && g?.bindings && !denied) {
      for (const b of g.bindings)
        add(
          k,
          n,
          links && b.error === '缺引' ? '排除' : result(links ? b.link : b.support),
          b.claim + ' · ' + (b.error || b.statement),
        )
    } else if (
      item &&
      !denied &&
      !sample &&
      item.question.trial &&
      item.report.task.rules.includes('引用')
    ) {
      const p = item.attempt?.output?.paper
      if (p?.proofs && p.verification) {
        const unknown = new Set(
          points(item, '无法验证')
            .filter((t) => t.hit)
            .map((t) => t.anchor),
        )
        for (const x of points(item, links ? '原文落点' : '引用正确')) {
          const proof = p.verification.checks.find((t) => 'claim-' + t.id === x.anchor)
          add(
            k,
            n,
            !proof || (links ? proof.error === '无法验证' : unknown.has(x.anchor))
              ? '未知'
              : result(x.hit),
            x.label,
          )
        }
        if (links)
          for (const [i, b] of p.proofs.entries())
            if (
              !item.attempt?.output?.sources[i]?.path ||
              p.verification.checks[i]?.error === '缺引'
            )
              add(k, n, '排除', b.id + ' · 缺引')
      }
    }
    if (!metrics[k]) {
      const skip =
        !denied &&
        (sample
          ? !!g?.bindings
          : item?.report.task.retrievalOnly ||
            !item?.report.task.rules.includes('引用') ||
            (!!item?.attempt?.output?.paper?.proofs && !!item.attempt.output.paper.verification))
      add(k, n, skip ? '排除' : '未知', skip ? '无适用对象' : missing)
    }
  }
  const located = findings.some((f) => !!f.first && ['偏差', '执行异常'].includes(f.kind))
  add(
    '可定位率',
    first,
    !failed ? '排除' : denied ? '未知' : result(located),
    !failed
      ? '非异常题'
      : denied
        ? missing
        : located
          ? nodeName(first)
          : gap
            ? '记录不足'
            : '待复核',
  )
  add(
    '记录缺口',
    first,
    denied ? '未知' : result(gap),
    gap ? findings.find((f) => f.kind === '记录不足')?.difference || missing : '已采集',
  )
  const rulings = [
    ...new Map(
      (a?.history ?? [])
        .filter((r) => (sample ? r.sample === id : !r.sample))
        .map((r) => [r.branch, r]),
    ).values(),
  ]
  add(
    '人工改判',
    13,
    !a || !d ? '未知' : !rulings.length ? '排除' : result(rulings.some((r) => changed(r, d))),
    rulings.map((r) => r.decision + ' · ' + r.note).join(' / ') || (!a ? missing : '尚未复核'),
  )
  function group(k: Dimension51, name: string, label: string, step = first) {
    const list = (groups[k] ??= [])
    if (!list.some((v) => v.group === name)) list.push({ group: name, id, step, label })
  }
  if (failed) {
    const fallback = denied ? '无权查看' : gap ? '记录不足' : '待复核'
    for (const f of findings) {
      const step = f.first ?? f.range?.[0] ?? first
      group(
        '首个偏差',
        f.kind === '偏差' && f.first ? nodeName(f.first) : f.kind,
        f.difference,
        step,
      )
      group('责任模块', f.owner || '暂不定责', f.difference, step)
    }
    if (!findings.length) {
      group('首个偏差', fallback, fallback)
      group('责任模块', '暂不定责', fallback)
    }
    for (const v of sample
      ? ['正式版']
      : evidence?.versions.length
        ? evidence.versions
        : ['未标注'])
      group('适用稿别', v, v)
    const required = sample ? deps?.map((p) => p.key) : item?.question.trial?.required
    const editions = required?.map((k) => facts[k]?.version_id).filter(Boolean)
    for (const v of editions?.length ? editions : ['未标注'])
      group('论文版本', v, '题目要求 · ' + v)
    const types = evidence?.errors ?? []
    for (const t of types.length
      ? types
      : findings.length
        ? findings.map((f) => (f.kind === '偏差' && f.first ? nodeName(f.first) + '异常' : f.kind))
        : [fallback])
      group('失败类型', t, t)
  }
  return { id, metrics, groups }
}
export function aggregate51(rows: Analysis[]) {
  const metrics = (Object.keys(definitions51) as Indicator[]).map((name) => {
    const units = rows.flatMap((r) => r.metrics[name])
    const count = (k: Bucket) => units.filter((u) => u.bucket === k).length
    const hit = count('分子'),
      total = hit + count('未命中')
    return { name, units, hit, total, unknown: count('未知'), excluded: count('排除') }
  })
  const groups = dimensions.map((name) => {
    const by = new Map<string, Cluster[]>()
    for (const row of rows)
      for (const x of row.groups[name] ?? []) {
        const l = by.get(x.group) ?? []
        l.push(x)
        by.set(x.group, l)
      }
    return {
      name,
      clusters: [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh')),
    }
  })
  return { metrics, groups }
}
