import { aggregate } from './quality.mjs'
import { cases, types } from './evaluation.mjs'
import { names } from './audit.mjs'
const fmt = ([a, b]) => (b ? a + '/' + b + ' (' + ((100 * a) / b).toFixed(1) + '%)' : '—')
function totals(rows) {
  const n = rows.length,
    q = aggregate(rows)
  const sum = (fn) => rows.reduce((s, r) => s + Number(fn(r)), 0)
  const median = rows.map((x) => x.ms).sort((a, b) => a - b)
  const answered = rows.filter((r) => r.delivered)
  return {
    回答通过: fmt(q.answer),
    模型意图匹配: fmt(q.intent),
    最终引用正确: fmt(q.citations),
    差异提示完整: fmt(q.warnings),
    必需观点覆盖: fmt(q.coverage),
    '原严格口径（模型原始选择）': fmt([sum((r) => r.rawStrict), n]),
    '原严格口径（产品交付）': fmt([sum((r) => r.basePass), n]),
    原始跨版或选版错误题数: sum((r) => r.rawIssues.some((k) => ['scope', 'version'].includes(k))),
    系统补证题数: sum((r) => !!r.delivered?.added.length),
    拦截题数: sum((r) => r.state === 'blocked'),
    请求或格式失败: sum((r) => ['request', 'format'].includes(r.state)),
    交付题数: answered.length,
    '总 tokens': sum((r) => r.tokens || 0),
    '耗时中位数（毫秒）': n
      ? (median[Math.floor(n / 2)] + median[Math.floor((n - 1) / 2)]) / 2
      : '—',
  }
}
function line(r) {
  if (!r) return '未运行'
  const q = r.quality
  const supplied = r.delivered?.claims.map((x) => x.measure + '@' + x.source).join('、')
  return (
    (q.answer ? '通过' : '未通过') +
    ' · 模型动作 ' +
    (types[r.action] || '未知') +
    ' · 原始选择 ' +
    (r.observed.join('、') || '无') +
    ' · 交付 ' +
    (supplied || r.delivered?.message || r.error || '无') +
    (r.delivered?.added.length ? ' · 系统补充 ' + r.delivered.added.join('、') : '') +
    (q.reasons.length ? ' · ' + q.reasons.join('、') : '') +
    (r.rawIssues.length ? ' · 原始问题 ' + r.rawIssues.map((k) => names[k]).join('、') : '')
  )
}
export function pairedReport(run) {
  const before = run.rows.filter((r) => r.variant === 'baseline'),
    after = run.rows.filter((r) => r.variant === 'guided')
  const a = totals(before),
    b = totals(after)
  const pairs = before.map((x) => [x, after.find((y) => y.id === x.id)]).filter((p) => p[1])
  const delta = (u, v) =>
    pairs
      .filter(([x, y]) => x.quality.answer === u && y.quality.answer === v)
      .map(([x]) => x.id)
      .join('、') || '无'
  const lines = [
    '# DeepSeek 科研问答 · 第二轮配对评测',
    '',
    run.started + ' · ' + run.model + ' · ' + pairs.length + ' / ' + cases.length + ' 对完成',
    '',
    '原方案与新版各跑同一题集一次，按题交替顺序。新版增加检索范围限定、证据补全和缺版处理。两组共享一套冻结的评分规则，原始决策与系统交付分开记录。',
    '',
    '| 指标 | 原方案 | 新版 |',
    '|---|---:|---:|',
    ...Object.keys(a).map((k) => '| ' + k + ' | ' + a[k] + ' | ' + b[k] + ' |'),
    '',
    '回答从未通过变为通过的题号为 ' +
      delta(false, true) +
      '。从通过变为未通过的题号为 ' +
      delta(true, false) +
      '。',
    '',
    '回答评分要求必需证据完整、引用和版本匹配、差异提示正确、拒答或缺版处理恰当，追问不混入其他指标。原始意图单独计分。引用分母为全部交付观点，覆盖分母为全部必需观点。差异提示只评需报告统计方法或显著性变化的题。原严格口径保留行为标签要求。',
    '',
    '所有调用均不使用本地回退。系统按预先整理的证据限定或补充内容。仅评估这两项研究的结构化选择，未评估任意论文的全文理解。',
    '',
    '## 逐题复盘',
    '',
  ]
  for (const c of cases) {
    const x = before.find((r) => r.id === c.id),
      y = after.find((r) => r.id === c.id)
    if (!x && !y) continue
    lines.push(
      '### ' + c.id + ' ' + c.question,
      '',
      '预期　' + c.expect,
      '',
      '- 原方案　' + line(x),
      '- 新版　' + line(y),
      '',
    )
  }
  return lines.join('\n')
}
