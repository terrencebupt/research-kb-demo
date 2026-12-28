import gold from '../docs/research/research-gold.json' with { type: 'json' }
import { evidence, sourceFor } from './data.mjs'

// The rubric is independent of the model prompt and is shared by both arms.
function valid(x) {
  const record = Object.values(gold.facts).find(
    (g) => g.version_id === x.version && g.measure === x.measure,
  )
  return !!(
    record &&
    record.evidence_ids.includes(x.id) &&
    x.dest === x.id &&
    evidence[x.dest]?.version === record.version_id &&
    sourceFor(x.dest).href === gold.sources[x.version].url &&
    JSON.stringify(x.value) === JSON.stringify(record.value)
  )
}
export function assess(c, output, checks, errors) {
  const claims = output.claims
  const correct = claims.filter(valid).length
  const covered = checks.filter((x) => !x.error).length
  const reasons = []
  if (output.failure) reasons.push('未交付模型回答')
  if (output.work !== c.selected_work) reasons.push('研究不匹配')
  if (covered < checks.length) reasons.push('必需观点或出处缺失')
  if (correct < claims.length) reasons.push('引用、数值或跳转错误')
  if (errors.some((k) => ['order', 'extra', 'unavailable', 'scope'].includes(k)))
    reasons.push('超出版本范围或顺序错误')
  if (output.difference !== c.difference) reasons.push('差异提示不符')
  if (
    ['insufficient', 'clarify', 'partial'].includes(c.action) &&
    (c.action !== output.action || !output.message)
  )
    reasons.push('未准确提示证据边界')
  if (
    c.action === 'followup' &&
    claims.some(
      (r) =>
        r.measure !== 'status' &&
        !c.required_facts.some(
          (k) => gold.facts[k].measure === r.measure && gold.facts[k].version_id === r.version,
        ),
    )
  )
    reasons.push('追问引入其他指标或版本')
  const warning = ['method', 'significance'].includes(c.difference)
  const intent = output.rawAction ?? output.action
  const change = warning
    ? !output.failure &&
      output.difference === c.difference &&
      covered === checks.length &&
      claims.some((x) => x.version.endsWith('.journal')) &&
      claims.some((x) => x.version.endsWith('.pre.v1')) &&
      correct === claims.length
    : null
  return {
    answer: !reasons.length,
    intent: intent === c.action,
    rawAction: intent,
    change,
    correct,
    cited: claims.length,
    covered,
    required: checks.length,
    reasons,
  }
}
export function aggregate(rows) {
  const sum = (k) => rows.reduce((n, r) => n + Number(r.quality[k]), 0)
  const n = rows.length
  return {
    answer: [sum('answer'), n],
    intent: [sum('intent'), n],
    citations: [sum('correct'), sum('cited')],
    coverage: [sum('covered'), sum('required')],
    warnings: [sum('change'), rows.filter((r) => r.quality.change !== null).length],
  }
}
