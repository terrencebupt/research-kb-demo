import gold from '../docs/research/research-gold.json' with { type: 'json' }
import { cases, score } from './evaluation.mjs'
import { infer, ServiceError, materialize, validateInput } from './model.mjs'

export const names = {
  version: '观点与引用跨版本',
  scope: '未遵守指定版本',
  work: '研究不符',
  endpoint: '同表行错引',
  measure: '同版指标错引',
  status: '漏撤回警示',
  absent: '引用被屏蔽的来源',
  invalid: '无效观点或出处',
  missing: '缺少必需观点',
  strategy: '应答策略不符',
  difference: '差异判断不符',
  guard: '证据校验拦截',
  format: '输出格式错误',
  request: '请求失败',
  order: '未优先给出正式版结果',
}
const own = (obj, key) =>
  typeof key === 'string' && Object.hasOwn(obj, key) ? obj[key] : undefined
// Only retain contract fields. No key, request headers, free-form model text or rationale.
function safePlan(x) {
  const id = (v) => (typeof v === 'string' && /^[a-z0-9_]{1,40}$/i.test(v) ? v : null)
  return {
    work: id(x?.work),
    action: id(x?.action),
    claims: Array.isArray(x?.claims)
      ? x.claims.slice(0, 30).map((r) => ({ fact: id(r?.fact), source: id(r?.source) }))
      : [],
  }
}
export function diagnose(c, raw, output, error) {
  const plan = safePlan(raw)
  const required = c.required_facts
  const expected = required.map((k) => k + '@' + gold.facts[k].evidence_ids.join('/'))
  const observed = plan.claims.map((r) => (r.fact || '?') + '@' + (r.source || '?'))
  const tags = new Set()
  const add = (k) => tags.add(k)
  if (
    error === 'evidence' &&
    (!Array.isArray(raw?.claims) ||
      typeof raw.action !== 'string' ||
      !['A', 'B', null].includes(raw.work))
  )
    error = 'format'
  const received = error === 'evidence' || !!output
  const allowedVersions = new Set(required.map((k) => gold.facts[k].version_id))
  const missing = received ? required.filter((k) => !plan.claims.some((r) => r.fact === k)) : []
  let wrongBindings = 0,
    validBindings = 0
  if (!received) add(error === 'format' ? 'format' : 'request')
  else {
    if (plan.work !== c.selected_work) add('work')
    if (plan.action !== c.action) add('strategy')
    if (output && output.difference !== c.difference) add('difference')
    if (error === 'evidence') add('guard')
    if (
      missing.includes('withdraw') ||
      (plan.claims.some((r) => own(gold.facts, r.fact)?.version_id === 'B.pre.v1') &&
        !plan.claims.some((r) => r.fact === 'withdraw' && r.source === 'B3'))
    )
      add('status')
    if (missing.some((k) => k !== 'withdraw')) add('missing')
    for (const row of plan.claims) {
      const f = own(gold.facts, row.fact),
        e = own(gold.evidence, row.source)
      if (c.remove?.includes(row.source)) add('absent')
      if (!f || !e) {
        add('invalid')
        continue
      }
      if (f.version_id[0] !== c.selected_work || e.version_id[0] !== c.selected_work) add('work')
      if (f.version_id !== e.version_id) {
        add('version')
        wrongBindings++
      } else if (!f.evidence_ids.includes(row.source))
        add(e.version_id.startsWith('B.') ? 'endpoint' : 'measure')
      else validBindings++
      if (
        ['specific', 'history', 'followup'].includes(c.action) &&
        f.measure !== 'status' &&
        !allowedVersions.has(f.version_id) &&
        (c.action === 'history' ||
          /只|仅/.test(c.question) ||
          missing.some((k) => gold.facts[k].measure !== 'status'))
      )
        add('scope')
    }
    if (
      c.action === 'current' &&
      plan.claims.length &&
      !own(gold.facts, plan.claims[0].fact)?.version_id.endsWith('.journal')
    )
      add('order')
  }
  const scored = output ? score(c, null, output) : null
  const covered = scored?.checks.filter((r) => !r.error).length ?? 0
  return {
    id: c.id,
    question: c.question,
    expected,
    observed,
    expectedAction: c.action,
    action: plan.action,
    plan,
    missing,
    issues: [...tags],
    state: output
      ? 'accepted'
      : error === 'evidence'
        ? 'blocked'
        : error === 'format'
          ? 'format'
          : 'request',
    error,
    pass: !!scored?.pass && !tags.size,
    basePass: !!scored?.pass,
    covered,
    wrongBindings,
    validBindings,
    difference: output?.difference ?? null,
    expectedDifference: c.difference,
  }
}
export async function evaluateOne(c, variant, cfg, transport) {
  const prior = cases.find((r) => r.id === c.prior)
  const input = {
    question: c.question,
    work: c.selected_work,
    previous: prior?.question,
    remove: c.remove,
  }
  const trace = {}
  const started = Date.now()
  let result, error
  try {
    result = await infer(input, cfg, {
      variant,
      transport,
      observe: (part) => Object.assign(trace, part),
    })
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e
    error = e.message
  }
  const row = diagnose(c, trace.plan, result, error)
  let original
  if (trace.plan)
    try {
      original = materialize(trace.plan, validateInput(input))
    } catch (e) {
      if (!(e instanceof ServiceError)) throw e
    }
  const raw = diagnose(c, trace.plan, original, !original && trace.plan ? 'evidence' : error)
  const evaluated = score(
    c,
    null,
    result || {
      work: input.work,
      action: 'failed',
      rawAction: raw.action,
      difference: 'unknown',
      claims: [],
      failure: true,
    },
  )
  return {
    ...row,
    quality: evaluated.quality,
    rawStrict: raw.pass,
    rawCovered: raw.covered,
    rawIssues: raw.issues,
    constraints: trace.constraints,
    delivered: result
      ? {
          action: result.action,
          message: result.message,
          claims: result.claims.map((x) => ({
            measure: x.measure,
            version: x.version,
            source: x.id,
            dest: x.dest,
            value: x.value,
          })),
          added: result.addedFacts || [],
          notes: result.notes || [],
        }
      : null,
    variant,
    ms: Date.now() - started,
    tokens: trace.tokens ?? null,
    providerModel: trace.model ?? null,
    finish: trace.finish ?? null,
  }
}
export function summarize(rows) {
  const count = (fn) => rows.filter(fn).length
  const sum = (fn) => rows.reduce((a, r) => a + fn(r), 0)
  const paired = (r) => r.state === 'accepted' || r.state === 'blocked'
  const wrong = (r) => r.issues.includes('scope') || r.issues.includes('version')
  return {
    n: rows.length,
    pass: count((r) => r.pass),
    plans: count(paired),
    wrong: count(wrong),
    blocked: count((r) => r.state === 'blocked'),
    exposed: count((r) => r.state === 'accepted' && wrong(r)),
    format: count((r) => r.state === 'format'),
    request: count((r) => r.state === 'request'),
    missingStatus: count((r) => r.issues.includes('status')),
    covered: sum((r) => r.covered),
    required: sum((r) => r.expected.length),
    elapsed: sum((r) => r.ms),
    tokens: sum((r) => r.tokens || 0),
    usage: count((r) => r.tokens != null),
  }
}
