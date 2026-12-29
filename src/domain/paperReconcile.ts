import { evidenceRow } from './paperEvidence'
import { editionId, type ReportRow } from './paperBench'
import type { Claim, Shelf } from './paperQA'

export type Original = { version: string; doi: string; kind: string; hash: string }

// A hash observed on a matching file today does not establish historical provenance.
// Propose a target on a copy only. Never rewrite a source or infer a missing event.
export function matchEvidence(s: Shelf, f: Claim, manifest: Original[]) {
  const x = f.source
  const hash = x.fingerprint
  const params = new URLSearchParams(x.path.split('?')[1] || '')
  const start = x.anchorStart ?? (params.has('anchor') ? Number(params.get('anchor')) : undefined)
  const candidates = s.editions.flatMap((e) => {
    const version = editionId(e)
    if (
      !version ||
      !e.fingerprint ||
      e.n !== x.v ||
      e.name !== x.title ||
      e.fields.kind !== f.label.split(' · ')[0] ||
      (hash !== undefined && hash !== e.fingerprint)
    )
      return []
    const proofs = manifest.filter(
      (m) =>
        m.version === version &&
        m.hash === e.fingerprint &&
        m.doi === e.fields.doi &&
        m.kind === e.fields.kind,
    )
    if (proofs.length !== 1) return []
    return e.anchors.flatMap((a, index) => {
      if (a.start !== start || a.page !== x.page) return []
      const source = { ...x, item: e.id, index, paperRevision: s.revision }
      return evidenceRow(e, { ...f, source }, s.revision)
        ? [{ version, index, page: x.page, metric: f.metric }]
        : []
    })
  })
  if (candidates.length !== 1) return { status: candidates.length ? '歧义' : '未匹配' } as const
  if (!hash) return { status: '缺历史指纹', candidate: candidates[0] } as const
  return { status: '已核对', target: candidates[0] } as const
}

export function previewHistory(s: Shelf, rows: ReportRow[], manifest: Original[]) {
  const seen = new Set<string>()
  return rows.map((r) => {
    if (seen.has(r.id)) throw Error('历史题号重复，已停止试算')
    seen.add(r.id)
    return {
      id: r.id,
      log: r.answer?.trace?.slice(),
      summary: r.answer?.summary,
      order: r.answer?.facts.map((f) => f.id),
      checks: r.answer?.facts.map((f) => matchEvidence(s, f, manifest)) ?? [],
    }
  })
}
