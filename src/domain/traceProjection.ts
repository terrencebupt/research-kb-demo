import type { Diagnosis } from './diagnosis'
import { nodeName } from './diagnosis'
import type { Snapshot, Fields, Occurrence } from './retrievalTrace'
import type { Execution } from './paperExecution'

export type TraceView = {
  snapshot?: Snapshot
  originals?: import('./agents').Source[]
  diagnosis?: Diagnosis
  blind: boolean
  replay: boolean
  reason?: string
}
export const flowSteps = [4, 5, 6, 7, 8]
export function defaultStep(d?: Diagnosis) {
  const f = d?.findings.find((x) => x.first && x.kind !== '已纠正')
  return f?.first ?? d?.findings.find((x) => x.range)?.range?.[0] ?? (d?.status === '正常' ? 13 : 1)
}
export function diagnosisLabel(d?: Diagnosis) {
  if (!d || d.status === '记录不足') return '记录不足'
  if (d.status === '正常') return '无异常'
  return d.findings.some((x) => x.kind === '偏差' && x.first) ? '已定位' : '待复核'
}
export function flowState(s: Snapshot, n: number, id: string) {
  const node = s.nodes[n - 1]
  if (!node || node.state !== '完成')
    return node?.state === '跳过' && !node.reason?.includes('未采集') ? '跳过' : '缺记录'
  const pos = node.output.findIndex((x) => x.id === id)
  if (pos >= 0) return (n === 4 ? '命中' : n === 8 ? '送达' : '保留') + ' ' + (pos + 1)
  if (node.excluded.some((x) => x.id === id)) return '排除'
  return s.truncated ? '未知' : '—'
}
export function evidenceName(s: Snapshot, id: string) {
  const x = s.evidence[id]
  if (!x) return '未采集定位'
  const subject = x.endpoint?.toLowerCase().includes('pneumonia') ? '肺炎发生率' : x.endpoint
  return [
    x.edition || x.item,
    subject,
    x.metric,
    x.statistic,
    '第 ' + x.page + ' 页',
    x.anchorStart == null ? '切片 ' + (x.index + 1) : '行 ' + x.anchorStart,
  ]
    .filter(Boolean)
    .join(' · ')
}
export function evidenceCode(s: Snapshot, id: string) {
  const x = s.evidence[id]
  if (
    x?.edition === '正式版' &&
    x.metric === 'P' &&
    x.endpoint?.toLowerCase().includes('pneumonia')
  )
    return 'J'
  const occurrence = s.nodes[7]?.output.find((x) => x.id === id)
  return occurrence?.claim || 'R' + (Object.keys(s.evidence).indexOf(id) + 1)
}
export function flowRows(s: Snapshot, n: number) {
  const stage = s.nodes[n - 1]
  const grouped = new Map<string, { id: string; row: Occurrence; rejected: boolean }>()
  if (!stage || stage.state !== '完成') return []
  for (const row of stage.excluded) grouped.set(row.id, { id: row.id, row, rejected: true })
  for (const row of stage.output) grouped.set(row.id, { id: row.id, row, rejected: false })
  return [...grouped.values()].sort(
    (a, b) => Number(evidenceCode(s, b.id) === 'J') - Number(evidenceCode(s, a.id) === 'J'),
  )
}
export type TraceNode = {
  n: number
  title: string
  state: string
  ms?: number
  started?: number
  fields: Fields
  input: string
  output: string
  why?: string
  flag?: string
  parents: number[]
}
function label(n: number) {
  return nodeName(n).slice(4)
}
export function nodesFor(run: Execution, v: TraceView): TraceNode[] {
  const { snapshot: s, blind, replay } = v
  if (!s)
    return run.nodes.map((x, i) => ({
      n: i + 1,
      title: blind ? '执行步骤 ' + (i + 1) : x.name,
      state: x.state,
      ms: x.ms,
      input:
        blind && /可用范围|模拟|注入/.test(x.name) ? '独立判断时隐藏样本标识' : x.input || '未采集',
      output: blind && /模拟|注入/.test(x.name) ? '独立判断时隐藏变体说明' : x.detail,
      fields: {},
      parents: i ? [i] : [],
    }))
  const g = s.generation
  const names = (xs: string[]) => xs.map((id) => evidenceCode(s, id)).join('、')
  const list: TraceNode[] = s.nodes.map((x, i) => {
    const missing = x.reason?.includes('未采集')
    const fields = { ...x.fields }
    if (blind) {
      for (const key of ['决定', '题号', '任务 ID', '题集', '执行方式']) delete fields[key]
    }
    const hit = x.output.map((a) => a.id)
    const output = missing
      ? '记录缺失'
      : x.state !== '完成'
        ? x.reason || x.state
        : i < 3
          ? String([fields.范围, fields.终点, fields.实际查询][i] || '见本步配置')
          : hit.length
            ? names(hit)
            : s.truncated
              ? '无法核实完整输出'
              : '0 条'
    return {
      n: x.number,
      title: label(x.number),
      state: missing ? '缺记录' : x.state,
      ms: replay ? undefined : x.ms,
      started: replay ? undefined : x.started,
      fields: missing ? {} : fields,
      input: missing
        ? '未采集'
        : i === 0
          ? String(fields.原问 || '未采集')
          : i <= 3
            ? String(s.nodes[i - 1].fields.实际查询 || s.nodes[0].fields.原问 || '未采集')
            : names(x.input) || '无候选输入',
      output,
      why: missing || blind ? undefined : x.reason || (!replay ? x.difference : undefined),
      parents: x.parents.map((p) => Number(p.split('/N').at(-1))),
    }
  })
  for (const n of [9, 10, 11, 12, 13] as const) {
    const step = g?.nodes[n]
    const fields = { ...step?.fields }
    if (blind)
      for (const k of [
        '异常',
        '诊断依据',
        '前后校验',
        '原稿校验',
        '处置',
        '校验',
        '系统补齐',
        '撤回提示缺失',
        ...(g?.composition ? ['结束原因', '正文比对', '提纲'] : []),
      ])
        delete fields[k]
    const input =
      n === 9
        ? list[7].output
        : n === 10
          ? String(g?.nodes[9]?.fields.证据顺序 ?? '未采集')
          : n === 11
            ? g?.raw
            : n === 12
              ? g?.final
              : g?.grade?.standard
    const output =
      n === 9
        ? String(fields.输入观点 ?? fields.证据顺序 ?? '未采集')
        : n === 10
          ? g?.raw
          : n === 11
            ? g?.final
            : n === 12
              ? g?.bindings?.map((b) => b.claim + ' · ' + b.actual).join('\n') || '无绑定'
              : g?.grade?.result
    list.push({
      n,
      title: label(n),
      state: step?.state ?? '未采集',
      ms: replay ? undefined : step?.ms,
      started: replay ? undefined : step?.started,
      fields,
      input: step && step.state !== '跳过' ? input || '未采集' : '—',
      output: step?.state === '跳过' ? step.reason || '跳过' : output || '未采集',
      why: blind ? undefined : step?.reason,
      parents: [n - 1],
    })
  }
  if (!blind)
    for (const x of list) {
      const fs = v.diagnosis?.findings ?? []
      x.flag =
        fs.find((f) => f.first === x.n)?.kind ??
        (fs.some((f) => f.missed === x.n)
          ? '漏拦截'
          : fs.some((f) => f.affected.includes(x.n))
            ? '受影响'
            : x.state === '缺记录'
              ? '记录不足'
              : x.state === '失败' || x.state === '拦截'
                ? x.state
                : undefined)
    }
  return list
}
