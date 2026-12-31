import type { Snapshot } from './retrievalTrace'
import { difference } from './retrievalTrace'

// Local replay inputs only. The expected node numbers belong exclusively to the tests.
export type Variation = {
  omit?: boolean
  allow?: string[]
  wording?: string
  link?: boolean
  hide?: boolean
  promote?: boolean
  budget?: number
}
const variants: Variation[] = [
  { omit: true },
  { allow: ['预印本'] },
  { wording: '达到统计显著性' },
  { link: true },
  { omit: true, hide: true },
  { promote: true },
  { budget: 0 },
  {},
]
export function canReplay(s: Snapshot) {
  const g = s.generation
  return (
    s.path === '科研' &&
    !s.truncated &&
    g?.grade?.result === '通过' &&
    g.grade.dependencies?.some(
      (t) =>
        t.primary &&
        t.metric === 'P' &&
        t.topic === 'pneumonia' &&
        t.value === 0.112 &&
        t.ids.length === 1,
    ) &&
    g.bindings?.some(
      (b) => b.link && b.metric === 'P' && b.actual.includes('第 12 页') && s.evidence[b.ids[0]],
    ) &&
    ([9, 10, 11, 12, 13] as const).every((n) => g.nodes[n]?.state === '完成') &&
    s.nodes.every((n) => n.state === '完成')
  )
}
export function replay(source: Snapshot, change: Variation) {
  const s = structuredClone(source)
  const g = s.generation!,
    grade = g.grade!
  const target = grade.dependencies!.find(
    (t) => t.primary && t.topic === 'pneumonia' && t.metric === 'P',
  )!
  const id = target.ids[0],
    evidence = s.evidence[id]
  const proof = g.bindings!.find((b) => b.key === target.key)!
  const past = g.bindings!.find(
    (b) => b.actual.includes('第 12 页') && b.metric === 'P' && b.claim !== proof.claim,
  )!
  if (!past || !proof || !evidence) throw Error('缺少可比稿件')
  const [, , , recall, rank, govern, select, pack] = s.nodes
  const keep = new Set(select.output.map((x) => x.id)),
    index = new Map(select.output.map((x) => [x.id, x]))
  const context = new Map(pack.output.map((x) => [x.id, x]))
  if (change.omit) recall.output = recall.output.filter((x) => x.id !== id)
  recall.fields.行数 = recall.output.length
  const candidates = new Set(recall.output.map((x) => x.id))
  rank.input = [...candidates]
  rank.output = rank.output.filter((x) => candidates.has(x.id))
  govern.input = rank.output.map((x) => x.id)
  govern.output = rank.output.slice()
  const historic = s.evidence[past.ids[0]]
  govern.fields.主证稿件 = change.promote ? historic.item + '@' + historic.v : target.manuscript
  select.input = govern.output.map((x) => x.id)
  select.output = govern.output
    .filter(
      (x) =>
        keep.has(x.id) && (!change.allow || change.allow.includes(s.evidence[x.id].edition ?? '')),
    )
    .map((x) => index.get(x.id)!)
  const exclusions = new Map(select.excluded.map((x) => [x.id, x]))
  select.excluded = difference(govern.output, select.output, '稿别白名单未放行').map(
    (x) => exclusions.get(x.id) ?? x,
  )
  pack.input = select.output.map((x) => x.id)
  pack.output = select.output
    .slice(0, change.budget ?? select.output.length)
    .map((x) => context.get(x.id)!)
  pack.excluded = difference(select.output, pack.output, '超出上下文预算')
  pack.fields.字符数 = pack.output.reduce((sum, x) => sum + (x.length ?? 0), 0)
  pack.fields.预算 = change.budget === undefined ? '全部保留' : change.budget + ' 条'
  const sent = pack.output.find((x) => x.id === id)
  const has = (n: number) => s.nodes[n - 1].output.some((x) => x.id === id)
  const lead = pack.output.find(
    (x) =>
      s.evidence[x.id].item + '@' + s.evidence[x.id].v === govern.fields.主证稿件 &&
      s.evidence[x.id].metric === 'P',
  )
  const text =
    lead?.fact?.replace(
      '未达到统计显著性，不能据此断定无效',
      change.wording ?? '未达到统计显著性，不能据此断定无效',
    ) ?? '未取得正式版主证，无法确认是否显著。'
  g.raw = g.final = text
  g.nodes[9]!.fields = {
    输入观点: pack.output.map((x) => x.claim + ' · ' + x.fact),
    证据顺序: pack.output.map((x) => x.claim!),
  }
  g.nodes[10]!.fields = { 原始观点: lead ? [lead.claim + ' · ' + text] : [] }
  g.nodes[11]!.fields = { 交付: text }
  proof.statement = text
  proof.support = !!sent && lead?.id === id && text === sent.fact
  if (change.link) {
    proof.actual = past.actual
    proof.target = past.target
    proof.attached = past.attached
  }
  proof.link = !!sent && proof.actual !== past.actual
  if (!proof.link) proof.error = sent ? '声明与实际落点不同' : '缺引'
  g.bindings = sent ? [proof] : []
  grade.dependencies = [target]
  grade.assertions = grade.assertions.filter(
    (x) => x.expected === target.name && x.standard === grade.version,
  )
  const tests: Record<string, boolean> = {
    原始主证命中: has(4),
    筛选保留: has(7),
    上下文送达: has(8),
    观点支持: proof.support,
    链接命中: proof.link,
  }
  if (change.hide)
    for (const n of [4, 5, 6, 7]) {
      const item = s.nodes[n - 1]
      item.state = '跳过'
      item.reason = '本步未采集'
      item.input = []
      item.output = []
      item.excluded = []
      item.fields = {}
    }
  for (const x of grade.assertions) {
    const missing = change.hide && ['原始主证命中', '筛选保留'].includes(x.name)
    x.verdict = missing ? '未判' : tests[x.name] ? '通过' : '未通过'
    x.denominator = Number(!missing)
    x.ids = !missing && tests[x.name] ? [id] : []
    x.actual = missing ? '未采集' : tests[x.name] ? '符合' : '不符'
  }
  grade.metrics = grade.assertions.map((x) => ({
    name: x.name,
    total: x.denominator,
    hit: Number(x.verdict === '通过'),
    unknown: 1 - x.denominator,
  }))
  grade.result = grade.assertions.some((x) => x.verdict === '未通过') ? '未通过' : '通过'
  g.nodes[12]!.fields = { 声明: proof.declared, 实际: sent ? proof.actual : '无引用' }
  g.nodes[13]!.fields = { 样本原判: grade.result }
  return s
}
export function diagnosisTask(s: Snapshot) {
  if (!canReplay(s)) throw Error('需要完整且通过核验的正式版与初稿记录')
  return variants.map((change, i) => ({ id: 'diag-v11/T0' + (i + 1), snapshot: replay(s, change) }))
}

// Always derive the candidate from the frozen, authorized source, never from a submitted result.
export function replayInputs(sample: string): Variation {
  const pos = variants.findIndex((_, i) => sample === 'diag-v11/T0' + (i + 1))
  if (pos < 0 || pos === variants.length - 1) throw Error('仅未通过的诊断对照可登记')
  return structuredClone(variants[pos])
}
