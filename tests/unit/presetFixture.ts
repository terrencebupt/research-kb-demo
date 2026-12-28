import type { Shelf } from '../../src/domain/paperQA'
import { editionId } from '../../src/domain/paperBench'

// Export only evidence actually used by the statistical results, never the source PDFs.
export function publicFixture(s: Shelf) {
  const keys = new Map(s.editions.map((e) => [e.id, editionId(e)]))
  if (keys.size !== 6 || new Set(keys.values()).size !== 6 || [...keys.values()].includes(''))
    throw Error('原件指纹与公开研究清单不符')
  const editions = s.editions.map((e) => {
    const id = keys.get(e.id)!
    const rows = e.results!.outcomes
    const anchors = e.anchors.filter(
      (a) =>
        [e.results?.reason, e.results?.withdrawal].includes(a) ||
        rows.some((o) =>
          o.estimates.some(
            (v) =>
              v.anchor === a ||
              (a.page === v.anchor.page &&
                a.excerpt.includes(o.counts[1]) &&
                a.excerpt.includes(o.control)),
          ),
        ),
    )
    return { ...e, id, editable: false, extractionId: 'public-v1-' + id, anchors }
  })
  const history = s.history.map((h) => ({
    ...h,
    ids: h.ids.map((k) => keys.get(k)),
    event: 'review-' + keys.get(h.ids[1]),
    editor: '示范库',
    at: '2026-12-28',
  }))
  return { revision: 1, editions, history }
}
