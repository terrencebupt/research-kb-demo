import raw from '../domain/researchPreset.json' with { type: 'json' }
import { deriveFindings } from './paperConflicts'
import { paperWorks, planPaper, type Shelf, type Question } from '../domain/paperQA'
import type { Anchor } from '../domain/paper'

import { originals, presetName, presetId } from '../domain/paperSources'
export { originals, presetName, presetId }
// JSON loses object identity. The planner and scorer need the exact same row object.
export function openPreset(): Shelf {
  const data = structuredClone(raw) as unknown as Omit<Shelf, 'findings'>
  for (const e of data.editions) {
    function row(a: Anchor) {
      const match = e.anchors.find(
        (r) => r.page === a.page && r.start === a.start && r.excerpt === a.excerpt,
      )
      if (!match) throw Error('公开证据位置与版本不一致')
      return match
    }
    if (!originals[e.id] || !e.results || e.editable) throw Error('示范库材料不完整')
    for (const o of e.results.outcomes) for (const v of o.estimates) v.anchor = row(v.anchor)
    if (e.results.reason) e.results.reason = row(e.results.reason)
    if (e.results.withdrawal) e.results.withdrawal = row(e.results.withdrawal)
  }
  const shelf = { ...data, archive: [], findings: deriveFindings(data.editions, data.history) }
  if (shelf.editions.length !== 6 || paperWorks(shelf).length !== 2)
    throw Error('示范库版本关联异常')
  return shelf
}
export function askPreset(
  s: Shelf,
  input: Omit<Question, 'remote' | 'library'>,
  record?: import('../domain/paperExecution').RecordStep,
) {
  const question = input.question.trim()
  if (!question || question.length > 500) throw Error('请输入 1 至 500 字的问题')
  const a = planPaper(
    s,
    presetName,
    { ...input, question, library: presetId, remote: false },
    record,
  )
  if (a.delivery) a.delivery.method = '历史回放'
  for (const f of a.facts) {
    const x = f.source
    const row = s.editions.find((e) => e.id === x.item)?.anchors[x.index]
    if (!row || row.page !== x.page || !originals[x.item]) throw Error('出处核验失败，请重试')
    x.path = originals[x.item] + '#page=' + row.page
  }
  return a
}
