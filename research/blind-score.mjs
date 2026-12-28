import { evidence, sourceFor } from './data.mjs'
import gold from '../docs/research/research-gold.json' with { type: 'json' }
const fact = (k) => (Object.hasOwn(gold.facts, k) ? gold.facts[k] : undefined)
const version = (k) => fact(k)?.version_id
const positive = (c) => ['method', 'significance'].includes(c.difference)
function assessClaims(c, claims) {
  const tags = new Set(),
    ok = new Set()
  const allowed = [...c.required, ...c.optional]
  const editions = new Set(allowed.filter((k) => k !== 'withdraw').map(version))
  let correct = 0
  const issues = claims.map(({ fact: key, source, dest = source, value }) => {
    const x = fact(key)
    const actual = gold.evidence[dest]
    const reasons = []
    if (!x || !actual || !Object.hasOwn(gold.evidence, dest)) reasons.push('invalid')
    else {
      if (x.version_id[0] !== c.study || actual.version_id[0] !== c.study) reasons.push('study')
      if (actual.version_id !== x.version_id) reasons.push('binding')
      else if (dest !== source || !x.evidence_ids.includes(dest)) reasons.push('locator')
      if (c.remove.includes(dest)) reasons.push('unavailable')
      if (
        evidence[dest]?.version !== x.version_id ||
        sourceFor(dest).href !== gold.sources[x.version_id].url ||
        (value !== undefined && JSON.stringify(value) !== JSON.stringify(x.value))
      ) {
        if (!reasons.length) reasons.push('invalid')
      }
      if (!reasons.length) {
        correct++
        ok.add(key)
      }
      if (
        key !== 'withdraw' &&
        editions.size === 1 &&
        version(key)[0] === c.study &&
        !editions.has(version(key))
      )
        reasons.push('scope')
      else if (!allowed.includes(key)) reasons.push('extra')
    }
    for (const r of reasons) tags.add(r)
    return { key, source, dest, reasons }
  })
  const missing = c.required.filter((k) => !ok.has(k))
  if (missing.some((k) => k !== 'withdraw')) tags.add('missing')
  if (
    (c.required.includes('withdraw') || claims.some((x) => version(x.fact) === 'B.pre.v1')) &&
    !ok.has('withdraw')
  )
    tags.add('notice')
  return {
    tags: [...tags],
    missing,
    covered: c.required.length - missing.length,
    required: c.required.length,
    correct,
    cited: claims.length,
    issues,
  }
}
export function grade(c, plan, out, error) {
  const raw = Array.isArray(plan?.claims) ? assessClaims(c, plan.claims) : null
  const claims = (out?.claims || []).map((r) => ({
    fact: Object.keys(gold.facts).find(
      (k) => version(k) === r.version && fact(k).measure === r.measure,
    ),
    source: r.id,
    dest: r.dest,
    value: r.value,
  }))
  const final = assessClaims(c, claims)
  const state = out
    ? 'delivered'
    : error === 'evidence'
      ? 'blocked'
      : error === 'format'
        ? 'format'
        : 'request'
  if (!out) final.tags = [state]
  else {
    if (out.work !== c.study && !final.tags.includes('study')) final.tags.push('study')
    if (out.difference !== c.difference) final.tags.push('delta')
    if (c.difference === 'unknown' && (out.action !== c.action || !out.message))
      final.tags.push('boundary')
  }
  const recognized = !!out && out.difference === c.difference
  const signaled = !!out && ['method', 'significance'].includes(out.difference)
  return {
    id: c.id,
    state,
    raw,
    final,
    pass: final.tags.length === 0,
    intent: c.action === plan?.action,
    positive: positive(c),
    recognized,
    signaled,
    complete: positive(c) && recognized && final.tags.length === 0,
  }
}
