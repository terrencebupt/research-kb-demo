import { stages, type Snapshot, type Fields } from './retrievalTrace'
import type { Dependency } from './scoreTrace'

export const nodeNames = [
  '',
  ...stages,
  '指令与请求',
  '生成输出',
  '校验与后处理',
  '引用绑定',
  '评分与复核',
]
export const nodeName = (n: number) => 'N' + String(n).padStart(2, '0') + ' ' + nodeNames[n]
export type Finding = {
  fact: string
  kind: '偏差' | '记录不足' | '标注争议' | '执行异常' | '已纠正'
  first?: number
  range?: [number, number]
  difference: string
  upstream: string
  affected: number[]
  missed?: number
  next: string
  owner?: string
  ids: string[]
}
export type Diagnosis = { status: '正常' | '需复核' | '记录不足' | '待评审'; findings: Finding[] }
export type Ruling = {
  sample?: string
  at: number
  by: string
  decision: string
  note: string
  advice: string
  branch: number
  basis: string
}
export type DecisionLog = { canReview: boolean; history: Ruling[] }
export const actions = [
  '接受建议',
  '记录不足',
  '无异常',
  '标注争议',
  ...nodeNames.slice(1).map((_, i) => nodeName(i + 1)),
]
const owners = [
  '',
  '权限管理',
  '意图识别',
  '查询规划',
  '检索',
  '排序',
  '知识治理',
  '证据筛选',
  '上下文编排',
  '请求构建',
  '回答生成',
  '交付校验',
  '引用服务',
  '评测运营',
]
const suggestions = [
  '',
  '',
  '',
  '',
  '核对通道与索引输入，当前记录不能区分分词和索引原因。',
  '核对排名、去重与版本窗口。',
  '复核撤回状态和主证资格。',
  '检查选证规则与排除理由。',
  '检查上下文预算与截断顺序。',
  '核对模板变量与请求证据。',
  '按原请求检查结论与统计量。',
  '对照原稿与交付前改写。',
  '对照稿件、指纹、页码、表格行与跳转地址。',
  '独立复核评分标准及原件。',
]
const arr = (v: Fields[string]) => (Array.isArray(v) ? v : [])
const topic = (v: string) =>
  /pneumonia|肺炎/i.test(v)
    ? 'pneumonia'
    : /crp|c反应蛋白/i.test(v)
      ? 'crp'
      : /mortality|死亡/i.test(v)
        ? 'mortality'
        : ''
function eligible(s: Snapshot, t: Dependency) {
  const [a, b, c] = s.nodes
  if (!t.manuscript || !t.study || !arr(a?.fields.可见稿件).includes(t.manuscript))
    return '补核唯一标准、稿件修订及当时授权范围。'
  const semantic = b?.fields
  if (
    !semantic ||
    semantic.实际研究 !== t.study ||
    (semantic.指定研究 && semantic.指定研究 !== t.study) ||
    (t.primary && semantic.稿别 === '预印本')
  )
    return '核对研究、继承语义和稿别范围。'
  const q = c?.fields.实际查询
  if (typeof q !== 'string' || !q || !c.fields.通道) return '补采实际查询及通道。'
  if (t.topic) {
    const intent = topic(String(semantic.主题 || semantic.终点 || ''))
    if (
      intent !== t.topic ||
      (topic(q) && topic(q) !== t.topic) ||
      (t.primary && /只.*预印本/.test(q))
    )
      return '核对终点、问题语义和查询是否一致。'
  }
  return ''
}
// Only compare a scoped P statement. Free prose without a unique statistic is inconclusive.
function significant(text: string | undefined, value: number | undefined) {
  if (!text || value === undefined) return
  const numbers = [...text.matchAll(/\bP\s*[=＝]?\s*(0?\.\d+|1\b)/gi)]
  if (numbers.length !== 1) return
  if (Number(numbers[0][1]) !== value) return false
  if (/未达到统计显著|不显著|未显著/.test(text)) return value >= 0.05
  if (/达到统计显著|显著降低|显著更低/.test(text)) return value < 0.05
}
function walk(s: Snapshot, t: Dependency): Finding[] {
  const g = s.generation!,
    grade = g.grade!,
    result: Finding[] = []
  const checks = grade.assertions.filter(
    (x) => x.expected === t.name && x.standard === grade.version,
  )
  const failed = (name: string) => checks.some((x) => x.name === name && x.verdict === '未通过')
  const b = g.bindings?.find((x) => x.key === t.key)
  const base = { fact: t.name, ids: t.ids, affected: [] as number[] }
  const gap = (from: number, to: number, why: string, prior = '') => {
    result.push({
      ...base,
      kind: '记录不足',
      range: [from, to],
      difference: why,
      upstream: prior || '无法核实连续证据',
      next: '补采 ' + nodeName(from) + ' 至 ' + nodeName(to) + ' 的输入、输出和依赖后重新执行。',
    })
    return result
  }
  const add = (
    n: number,
    difference: string,
    upstream: string,
    affected: number[],
    extra: Partial<Finding> = {},
  ) =>
    result.push({
      ...base,
      kind: '偏差',
      first: n,
      difference,
      upstream,
      affected,
      owner: owners[n],
      next: suggestions[n],
      ...extra,
    })
  const required =
    failed('上下文送达') ||
    failed('观点支持') ||
    failed('链接命中') ||
    failed('筛选保留') ||
    failed('原始主证命中')
  const passed = checks.length === 5 && checks.every((x) => x.verdict === '通过')
  const scope = eligible(s, t)
  const nodes = s.nodes
  const at = (n: number) => nodes[n - 1]
  const seen = (n: number) => at(n)?.output.find((x) => t.ids.includes(x.id))
  const sent = seen(8)
  const fields = (n: 9 | 10 | 11) => g.nodes[n]?.fields ?? {}
  const statement = (n: 9 | 10, k: string) =>
    arr(fields(n)[k]).find((x) => x.startsWith(sent?.claim + ' · '))
  const judge = (v?: string) => (t.metric === 'P' ? significant(v, t.value) : undefined)
  const input = statement(9, '输入观点'),
    raw = statement(10, '原始观点')
  const before = judge(raw),
    after = judge(b?.statement)
  const roles = arr(at(6)?.fields.稿件角色)
  const main = at(6)?.fields.主证稿件
  const withdrawn =
    t.primary &&
    typeof main === 'string' &&
    roles.some((r) => r.startsWith(main + ' · ') && r.includes('已撤回'))
  if (scope || nodes.slice(0, 3).some((n) => n.state !== '完成'))
    return gap(1, 3, scope || '范围、理解或计划有缺口。')
  if (!checks.length || !t.metric || t.ids.length > 1)
    return gap(4, 13, '缺少对应断言或唯一预期证据。')
  let prior = 'N01–N03 允许该稿件，研究、终点与检索计划相符'
  let missing = 0
  for (let n = 4; n <= 8; n++) {
    const node = at(n),
      hit = seen(n)
    if (!node || node.state !== '完成') {
      missing ||= n
      continue
    }
    if (missing)
      return gap(
        missing,
        n,
        '中间记录缺失，' + nodeName(n) + (hit ? ' 有主证' : ' 已无主证'),
        prior,
      )
    if (
      !node.parents.includes(at(n - 1).id) ||
      (n > 4 && seen(n - 1) && !node.input.includes(seen(n - 1)!.id))
    )
      return gap(n - 1, n, '依赖或交接记录不一致。', prior)
    if (n === 4 && node.fields.行数 !== node.output.length)
      return gap(4, 8, '无法确认候选集合完整。', prior)
    if (n === 6 && withdrawn) {
      add(6, '已撤回稿被选作主证 · ' + main, prior, [7, 8, 10, 13])
      return result
    }
    if (!hit) {
      if (t.metric === 'count' || at(8)?.output.some((x) => t.ids.includes(x.id)) || !required)
        return gap(n, 8, '可能存在补取或记录冲突，需要核对实际来源。', prior)

      const excluded = node.excluded.find((x) => t.ids.includes(x.id))
      if (n > 4 && !excluded) return gap(n - 1, n, '缺少该证据的排除或截断记录。', prior)
      add(
        n,
        excluded?.reason || '完整候选集合未包含预期主证',
        prior,
        [4, 5, 6, 7, 8, 9, 10, 13].filter((i) => i > n),
      )
      return result
    }
    prior =
      nodeName(n) +
      ' 保留主证 · 第 ' +
      (node.output.indexOf(hit) + 1) +
      ' 位' +
      (n === 6 ? '，未被治理排除' : '')
  }
  if (missing) return gap(missing, 8, '上下文送达无法核实。', prior)
  if (!sent?.claim || g.nodes[9]?.state !== '完成')
    return gap(8, 10, '缺少请求或上下文对应关系。', prior)
  if (!Array.isArray(fields(9).证据顺序)) return gap(8, 10, '未采集请求输入顺序。', prior)
  if (!arr(fields(9).证据顺序).includes(sent.claim)) {
    add(9, '输入包缺少 ' + sent.claim, prior, [10, 13])
    return result
  }
  if (failed('观点支持') || before === false || after === false) {
    if (
      judge(sent.fact) !== true ||
      judge(input) !== true ||
      before === undefined ||
      after === undefined ||
      g.nodes[10]?.state !== '完成' ||
      g.nodes[11]?.state !== '完成'
    )
      gap(8, 11, '缺少可逐项比对的输入、原稿或交付断言。', prior)
    else if (!before) {
      add(
        10,
        raw!,
        'N08 与 N09 一致 · ' + input,
        after ? [] : [11, 13],
        after ? { kind: '已纠正', next: 'N11 交付前已纠正，保留原始偏差供复查。' } : { missed: 11 },
      )
    } else if (!after) add(11, b!.statement, '原稿与输入相符 · ' + raw, [13])
    else gap(10, 11, '正文断言与结构化校验不一致。', prior)
  }
  if (failed('链接命中')) {
    if (b?.support && b.link === false && g.nodes[12]?.state === '完成' && b.declared) {
      add(
        12,
        [b.claim, b.error, '声明 ' + b.declared, '实际 ' + b.actual].join(' · '),
        'N08 已送达，交付观点与标准相符。',
        [13],
      )
    } else if (!result.length) gap(11, 12, '无法区分交付声明与实际绑定异常。', prior)
  }
  if (!result.length && passed && ([10, 11, 12] as const).some((n) => g.nodes[n]?.state !== '完成'))
    return gap(10, 12, '生成、交付或引用记录不完整。', prior)
  if (!result.length && !passed) gap(4, 13, '断言未判或证据口径不一致。', prior)
  return result
}

export function diagnose(s: Snapshot, changes: string[] = []): Diagnosis {
  const g = s.generation,
    grade = g?.grade
  const unknown = (difference: string, next: string): Diagnosis => ({
    status: '记录不足',
    findings: [
      {
        fact: '执行证据',
        kind: '记录不足',
        range: [1, 13],
        difference,
        next,
        upstream: '缺少可比的完整记录',
        affected: [],
        ids: [],
      },
    ],
  })
  if (s.truncated || changes.length > 1)
    return unknown(
      s.truncated || '同时更改了 ' + changes.join('、'),
      '补齐记录并逐项隔离变量后复测。',
    )
  if (g?.nodes[13]?.state === '失败')
    return {
      status: '待评审',
      findings: [
        {
          kind: '执行异常',
          first: 13,
          fact: '评分程序',
          difference: '判题执行中断，样本待评审',
          upstream: '保留当次交付',
          affected: [],
          ids: [],
          owner: '评测服务',
          next: '仅重试评分。',
        },
      ],
    }
  if (!grade) return unknown('未采集评分断言。', '请新建执行，不补写历史。')
  const findings: Finding[] = (grade.dependencies ?? []).flatMap((t) => walk(s, t))
  const r = grade.supplement,
    b = g.bindings?.find((x) => x.claim === r?.claim)
  if (
    r &&
    b &&
    !b.error &&
    grade.assertions.some((x) => x.name === '观点 ' + r.claim && x.verdict === '未通过')
  ) {
    findings.push({
      kind: '标注争议',
      first: 13,
      fact: r.claim + ' · ' + grade.standard,
      difference: '冻结标注未收录该观点，' + r.revision + ' 复核为可选补充。',
      upstream: b.actual,
      affected: [],
      ids: b.ids,
      owner: '评测运营',
      next: '复核标注覆盖范围，保留原判。',
    })
  }
  if (!findings.length && grade.result === '未通过')
    return unknown('失败断言缺少可核实的证据链。', '核查独立标准和逐步输入输出。')
  if (!findings.length && grade.result === '待评审') return { status: '待评审', findings }
  if (!findings.length && (!grade.dependencies?.length || grade.result !== '通过'))
    return unknown('没有完整的逐观点依赖。', '补采适用证据后重试。')
  return {
    status: findings.some((f) => f.kind !== '已纠正' && f.kind !== '记录不足')
      ? '需复核'
      : findings.some((f) => f.kind === '记录不足')
        ? '记录不足'
        : '正常',
    findings,
  }
}
