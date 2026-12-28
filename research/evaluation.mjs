import { assess } from './quality.mjs'
import gold from '../docs/research/research-gold.json' with { type: 'json' }
import { answer } from './engine.mjs'
import { evidence, sourceFor } from './data.mjs'
export const errors = {
  wrong_version: '跨版本错引',
  wrong_destination: '跳转目标错误',
  unsupported_measure: '统计指标错引',
  wrong_endpoint: '同表行错引',
  missing_withdrawal: '遗漏撤回警示',
  missing_citation: '缺少引用',
  unmatched: '观点缺失',
  mode: '应答策略不符',
  value: '数值不符',
}
export const types = {
  current: '当前结论',
  history: '历史版本',
  specific: '指定指标',
  correct: '纠正前提',
  trace: '来源追溯',
  compare: '版本对比',
  status: '文献状态',
  clarify: '澄清',
  partial: '证据缺失',
  followup: '追问',
  insufficient: '证据不足',
}
export const cases = gold.cases,
  faults = gold.faults
function check(key, claims) {
  const exp = gold.facts[key],
    ideal = exp.evidence_ids[0]
  const fact = claims.find((c) => c.measure === exp.measure && c.version === exp.version_id)
  const actual = fact?.dest
  let error = ''
  if (!fact) error = key === 'withdraw' ? 'missing_withdrawal' : 'unmatched'
  else if (!actual) error = 'missing_citation'
  else if (actual !== fact.id) error = 'wrong_destination'
  else if (
    evidence[actual]?.version !== exp.version_id ||
    sourceFor(actual).href !== gold.sources[exp.version_id].url
  )
    error = 'wrong_version'
  else if (!exp.evidence_ids.includes(actual))
    error = actual[0] === 'B' ? 'wrong_endpoint' : 'unsupported_measure'
  else if (JSON.stringify(fact.value) !== JSON.stringify(exp.value)) error = 'value'
  return { key, ideal, actual, exp, fact, error }
}
export function score(c, fault, generated) {
  const prior = cases.find((x) => x.id === c.prior)
  const output = generated
    ? structuredClone(generated)
    : answer(c.question, c.selected_work, prior?.question, c.remove)
  if (fault) {
    const target = output.claims.findIndex((cl) => cl.id === fault.source)
    if (target >= 0) {
      const claim = output.claims[target]
      if (fault.mutation === 'drop_status_and_notice') output.claims.splice(target, 1)
      else {
        claim.dest = fault.replace_with
        if (fault.mutation !== 'change_link_only_keep_label') claim.id = claim.dest
      }
    }
  }
  const checks = c.required_facts.map((k) => check(k, output.claims))
  const errors = checks.map((r) => r.error).filter(Boolean)
  if (
    c.action !== output.action ||
    c.difference !== output.difference ||
    output.work !== c.selected_work
  )
    errors.push('mode')
  if (output.failure) errors.push(output.category || 'request')
  if (c.action === 'specific' && /只|仅/.test(c.question)) {
    const allowed = new Set(c.required_facts.map((k) => gold.facts[k].version_id))
    if (output.claims.some((x) => x.measure !== 'status' && !allowed.has(x.version)))
      errors.push('scope')
  }
  if (
    c.action === 'current' &&
    output.claims.length &&
    !output.claims[0].version.endsWith('.journal')
  )
    errors.push('order')
  if (c.action === 'history' && output.claims.some((x) => x.version.endsWith('.journal')))
    errors.push('extra')
  if (['clarify', 'insufficient'].includes(c.action) && output.claims.length) errors.push('extra')
  if (output.claims.some((x) => c.remove?.includes(x.id))) errors.push('unavailable')
  return {
    quality: assess(c, output, checks, errors),
    id: fault?.id || c.id,
    c,
    output,
    checks,
    errors,
    pass: fault ? errors.length === 1 && errors[0] === fault.expected_error : !errors.length,
  }
}
export const execute = () => ({
  normal: cases.map((c) => score(c)),
  bad: faults.map((f) =>
    score(
      cases.find((c) => c.id === f.base_case),
      f,
    ),
  ),
})

export async function evaluateModel(request, signal, onProgress) {
  const normal = []
  for (const c of cases) {
    if (signal.aborted) throw Error('已停止')
    const previous = cases.find((row) => row.id === c.prior)?.question
    let output
    try {
      output = await request(
        { work: c.selected_work, question: c.question, previous, remove: c.remove },
        signal,
      )
    } catch (e) {
      if (signal.aborted) throw Error('已停止')
      output = {
        action: 'failed',
        rawAction: e.rawAction,
        difference: 'unknown',
        work: c.selected_work,
        claims: [],
        message: e.message,
        failure: true,
        category: e.code === 'evidence' ? 'blocked' : e.code === 'format' ? 'format' : 'request',
      }
    }
    normal.push(score(c, null, output))
    onProgress(normal.length)
    if (normal.length >= 3 && normal.slice(-3).every((r) => r.output.category === 'request'))
      throw Error('连续 3 次请求失败，已停止评测。' + output.message)
  }
  return { normal, bad: execute().bad, scope: '模型问答，故障注入独立使用本地标准样例' }
}
