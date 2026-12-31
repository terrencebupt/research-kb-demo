import { consistentDelivery } from './paperDelivery'
import extra from '../../docs/research/supplement-v1.json' with { type: 'json' }
import { bench, judge, editionId, type ReportRow } from './paperBench'
import type { Shelf } from './paperQA'
import { auditClaim } from './paperAudit'
import { presetId } from './paperSources'

export function capture(s: Shelf, q: import('./paperQA').Question, row: ReportRow) {
  if (q.previous) row.priorScope = structuredClone(q.previous)
  const review = supplement(s, row)
  if (review) row.review = review
  return row
}

// Post-hoc adjudication is intentionally separate from the frozen score and ticket state.
export function supplement(s: Shelf, row: ReportRow) {
  const a = row.answer
  if (
    !a ||
    row.id !== extra.case ||
    row.failed ||
    row.pass ||
    row.wrongVersion ||
    row.missing.length ||
    row.landed !== row.links ||
    row.correct + 1 !== row.cited ||
    a.revision !== s.revision
  )
    return
  const optional = a.facts.filter((f) => f.metric === extra.metric)
  if (optional.length !== 1) return
  const f = optional[0],
    e = s.editions.find((e) => e.id === f.source.item)
  if (
    !e ||
    editionId(e) !== extra.version ||
    f.endpoint !== extra.endpoint ||
    f.source.page !== extra.page ||
    JSON.stringify(f.value) !== JSON.stringify(extra.value) ||
    f.significant !== extra.significant ||
    auditClaim(s, a, f).error
  )
    return
  const matched = e.results?.outcomes.some(
    (o) =>
      o.endpoint === extra.endpoint &&
      o.arm === extra.arm &&
      o.counts.join() === extra.events.join() &&
      o.estimates.some(
        (v) =>
          v.metric === extra.metric &&
          v.anchor.start === e.anchors[f.source.index]?.start &&
          v.anchor.page === extra.page,
      ),
  )
  if (!matched || !f.text.includes(extra.arm) || a.facts.some((x) => auditClaim(s, a, x).error))
    return
  // Re-score only the remaining mandatory claims under the frozen P6 policy.
  // Validate the actual delivery first, and leave it intact on the original row.
  if (a.delivery && !consistentDelivery(a)) return
  const base = judge(
    s,
    bench.find((c) => c.id === extra.case)!,
    { ...a, delivery: undefined, facts: a.facts.filter((x) => x !== f) },
    a.library === presetId ? 'public' : 'library',
  )
  if (!base.pass) return
  return { revision: extra.revision, claim: f.id, correct: base.correct + 1, cited: base.cited + 1 }
}
