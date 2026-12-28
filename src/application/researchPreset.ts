import raw from '../domain/researchPreset.json'
import { deriveFindings } from './paperConflicts'
import { paperWorks, planPaper, type Shelf, type Question } from '../domain/paperQA'
import type { Anchor } from '../domain/paper'

const pre = 'https://www.medrxiv.org/content/medrxiv/early/2021/'
export const originals: Record<string, string> = {
  'A.pre.v1': pre + '07/10/2021.07.06.21260085.full.pdf',
  'A.journal': 'https://pmc-oa-opendata.s3.amazonaws.com/PMC8686571.1/PMC8686571.1.pdf',
  'B.pre.v1': pre + '07/11/2021.07.08.21259912.full.pdf',
  'B.notice.v2': pre + '08/05/2021.07.08.21259912.full.pdf',
  'B.pre.v3': pre + '08/19/2021.07.08.21259912.full.pdf',
  'B.journal':
    'https://cdn.fortunescholar.org/articles/efficacy-and-safety-of-andrographis-paniculata-extract-in-patients-with-mild.pdf',
}
export const presetName = '公开论文示范库'
export const presetId = 'public-paper-sample'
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
  const shelf = { ...data, findings: deriveFindings(data.editions, data.history) }
  if (shelf.editions.length !== 6 || paperWorks(shelf).length !== 2)
    throw Error('示范库版本关联异常')
  return shelf
}
export function askPreset(s: Shelf, input: Omit<Question, 'remote' | 'library'>) {
  const question = input.question.trim()
  if (!question || question.length > 500) throw Error('请输入 1 至 500 字的问题')
  const a = planPaper(s, presetName, { ...input, question, library: presetId, remote: false })
  for (const f of a.facts) {
    const x = f.source
    const row = s.editions.find((e) => e.id === x.item)?.anchors[x.index]
    if (!row || row.page !== x.page || !originals[x.item]) throw Error('出处核验失败，请重试')
    x.path = originals[x.item] + '#page=' + row.page
  }
  return a
}
