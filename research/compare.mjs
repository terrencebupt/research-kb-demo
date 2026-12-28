import { pairedReport } from './paired.mjs'
import { config } from './model.mjs'
import { cases } from './evaluation.mjs'
import { evaluateOne, names, summarize } from './audit.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const ratio = (n, d) => (d ? n + '/' + d + ' (' + ((100 * n) / d).toFixed(1) + '%)' : '—')
const labels = {
  accepted: '通过服务端校验',
  blocked: '已被拦截',
  format: '格式异常',
  request: '请求失败',
}
const tips = {
  version: '根据版本和指标双重筛选，禁止从相邻行拼接来源。',
  scope: '单版限定应在选取观点前生效，历史数值和撤回声明分别处理。',
  status: '撤回稿每次出现都应附上指向撤回声明的引用。',
  measure: '同时核对统计量名称和图表位置，不能只看 DOI。',
  endpoint: '先定位终点行，再核对数值。',
  absent: '只允许本轮实际可用的证据编号。',
  order: '总体结论将正式版排在历史稿之前。',
  work: '切换论文时清除上一论文的约束。',
  strategy: '检查意图映射，逐项区分追问、纠正和单一指标查询。',
  missing: '核查遗漏观点和原文的对应关系。',
  difference: '分别核对统计口径变化、显著性变化及无变化。',
  invalid: '检查输出结构和证据白名单。',
  guard: '复核模型原始选择与服务端约束。',
  format: '检查返回格式及截断标志。',
  request: '先排查连接、鉴权或配额。',
}
export function report(run) {
  const { rows } = run
  const before = rows.filter((r) => r.variant === 'baseline'),
    after = rows.filter((r) => r.variant === 'candidate')
  const a = summarize(before),
    b = summarize(after)
  const pairs = before.map((x) => [x, after.find((y) => y.id === x.id)]).filter(([, y]) => y)
  const comparable = pairs.filter((pair) =>
    pair.every((r) => ['accepted', 'blocked'].includes(r.state)),
  )
  const change = (from, to) =>
    comparable
      .filter(([x, y]) => x.pass === from && y.pass === to)
      .map(([x]) => x.id)
      .join('、') || '无'
  const table = [
    ['问答通过 / 已请求', (r) => ratio(r.pass, r.n)],
    ['原始错引或选错版本 / 可判定回答', (r) => ratio(r.wrong, r.plans)],
    ['通过校验后仍有版本问题 / 已放行', (r) => ratio(r.exposed, r.plans - r.blocked)],
    ['证据校验拦截', (r) => r.blocked],
    ['漏撤回提示', (r) => r.missingStatus],
    ['必需观点有效覆盖', (r) => ratio(r.covered, r.required)],
    ['输出格式异常', (r) => r.format],
    ['请求失败', (r) => r.request],
    ['平均耗时（毫秒）', (r) => (r.n ? Math.round(r.elapsed / r.n) : '—')],
    ['已报告 token 数', (r) => (r.usage ? r.tokens + '（' + r.usage + ' 次）' : '—')],
  ]
  const lines = [
    '# DeepSeek 论文版本引用评测',
    '',
    run.started +
      ' · ' +
      run.model +
      ' · ' +
      (rows.length === 2 * cases.length ? '两组已跑完' : '评测未跑完，请勿据此推断优化效果'),
    '',
    '原方案使用上一版提示词，候选方案增加选版检查和证据字段。两组使用相同的 20 道题、服务端校验与评分规则。每题每组各请求一次，交替先后顺序，不使用本地回退或故障注入。',
    '',
    '| 指标 | 原方案 | 候选方案 |',
    '| --- | ---: | ---: |',
    ...table.map(([name, fn]) => '| ' + name + ' | ' + fn(a) + ' | ' + fn(b) + ' |'),
    '',
    '两组均可判定的配对题有 ' +
      comparable.length +
      ' 道。可判定包含被服务端拦截的结构化选择。请求和格式失败计为问答未通过，不作为版本错引。',
    '',
    '从未通过到通过的题号为 ' +
      change(false, true) +
      '。从通过到未通过的题号为 ' +
      change(true, false) +
      '。',
    '',
    '错引按题去重，包含观点与来源版本不符，以及违反指定版本范围。指标错引、遗漏和顺序错误单列。评测仅覆盖这两项研究，单次运行只能描述本批样例。',
    '',
    '## 逐题复盘',
    '',
  ]
  const show = (r) =>
    r
      ? (r.pass ? '通过' : '未通过') +
        ' · ' +
        labels[r.state] +
        ' · ' +
        (r.action || '—') +
        ' · ' +
        (r.observed.join('、') || '无引用') +
        ' · ' +
        (r.issues.map((k) => names[k]).join('、') || '无异常') +
        (r.error ? ' (' + r.error + ')' : '')
      : '未运行'
  for (const c of cases) {
    const x = before.find((r) => r.id === c.id),
      y = after.find((r) => r.id === c.id)
    if (!x && !y) continue
    const ref = x || y
    const issues = new Set([...(x?.issues || []), ...(y?.issues || [])])
    lines.push(
      '### ' + c.id + ' ' + c.question,
      '',
      '预期为 ' +
        ref.expectedAction +
        ' · ' +
        (ref.expected.join('、') || '无引用') +
        '。' +
        c.expect +
        '。',
      '',
      '- **原方案**　' + show(x),
      '- **候选方案**　' + show(y),
      '',
    )
    if (issues.size) lines.push('复核建议　' + [...issues].map((k) => tips[k]).join(''), '')
  }
  return lines.join('\n')
}
async function runLive() {
  const cfg = config()
  if (
    !cfg.deepseek ||
    !cfg.enabled ||
    ![
      'https://api.deepseek.com/chat/completions',
      'https://api.deepseek.com/v1/chat/completions',
    ].includes(cfg.url)
  ) {
    console.error(
      '未配置 DeepSeek 官方接口及密钥，未发起评测。请在仓库根目录运行 ./configure-model.command。',
    )
    process.exitCode = 1
    return
  }
  const started = new Date().toISOString()
  const dir = fileURLToPath(
    new URL('../artifacts/deepseek/' + started.replaceAll(':', '-') + '/', import.meta.url),
  )
  await mkdir(dir, { recursive: true })
  const run = {
    started,
    protocol: 'paired-v2',
    model: cfg.model,
    temperature: 0,
    thinking: 'disabled',
    maxTokens: 768,
    rows: [],
  }
  console.log('本次报告目录', dir)
  let failures = 0
  for (const [i, c] of cases.entries()) {
    for (const variant of i % 2 ? ['guided', 'baseline'] : ['baseline', 'guided']) {
      const row = await evaluateOne(c, variant, cfg)
      run.rows.push(row)
      console.log(
        run.rows.length + '/40',
        variant,
        row.id,
        row.quality.answer ? '回答通过' : row.quality.reasons.join(','),
        row.error || '',
        row.ms + 'ms',
      )
      await writeFile(join(dir, 'trace.json'), JSON.stringify(run, null, 2))
      await writeFile(join(dir, 'report.md'), pairedReport(run))
      failures = row.state === 'request' ? failures + 1 : 0
      if (['auth', 'balance', 'model', 'limit'].includes(row.error) || failures >= 3) {
        console.error('已停止，保留部分报告。请检查连接、权限与配额。')
        process.exitCode = 1
        return
      }
    }
  }
  console.log(pairedReport(run).split('## 逐题复盘')[0])
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLive()
