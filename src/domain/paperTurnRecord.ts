import { consistentDelivery } from './paperDelivery'
import type { Edition } from './paperLinks'
import type { PaperAnswer, Shelf } from './paperQA'
import { reviewAnswer } from './paperReview'
import { evidenceRow } from './paperEvidence'
import { libraryPath } from './paperSources'
import { bench, judge, policy, type Trial } from './paperBench'
import { datasetKey, type Dataset } from './evaluations'

// Only the published wording and the corresponding V1.0 prompt are aliases.
// A follow-up, a nearby number or a keyword match is not a standard question.
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[?。]$/, '')
const b01 = bench.find((c) => c.id === 'B01')!
export function isB01(q: string) {
  return [b01.question, '穿心莲提取物能显著降低肺炎发生率吗？'].some(
    (x) => normalize(q) === normalize(x),
  )
}

export function regressionSet(library: string): Dataset {
  return {
    id: 'research-regression-' + library,
    version: 1,
    name: '公开论文回归集 · 20 题',
    kind: '科研',
    library,
    published: Date.now(),
    rows: bench
      .filter((c) => !!c.original)
      .map((trial) => ({
        id: trial.id,
        question: trial.question,
        expected: '',
        evidence: '',
        trial,
      })),
  }
}
export function referenceFor(d: Dataset, trial: Trial, a: PaperAnswer) {
  const row = judge(recordShelf(a), trial, a)
  return {
    dataset: datasetKey(d),
    name: d.name,
    version: d.version,
    policy,
    id: trial.id,
    question: trial.question,
    expect: trial.original?.expect,
    forbid: trial.original?.forbid,
    targets: row.targets?.map(({ key, label, hit }) => ({ key, label, hit })),
    proofs: row.proofs?.map(({ id, key, correct, landed }) => ({ id, key, correct, landed })),
  }
}
export type AnswerRecord = {
  editions: Edition[]
  review: ReturnType<typeof reviewAnswer>
  standard?: ReturnType<typeof referenceFor>
}
// Capture the explanation when the answer is composed. No live reviews, access lists,
// reviewer notes, unrelated manuscripts or full PDF text belong to a historical turn.
export function captureAnswer(s: Shelf, a: PaperAnswer): AnswerRecord {
  if (a.delivery && !consistentDelivery(a)) throw Error('交付正文与引用不一致')
  const editions: Edition[] = []
  for (const e of s.editions) {
    const claims = a.facts.filter((f) => f.source.item === e.id)
    if (!claims.length) continue
    const anchors: Edition['anchors'] = []
    for (const f of claims) {
      const row = evidenceRow(e, f, a.revision),
        x = f.source
      if (
        !row ||
        x.library !== a.library ||
        x.anchorStart !== row.start ||
        x.fingerprint !== e.fingerprint ||
        x.path !== libraryPath(a.library, e.id, e.n, row.page, row.start, e.extractionId)
      )
        throw Error('原文与引用不一致，请核对解析结果后再提问。')
      anchors[x.index] = row
    }
    const results = e.results && {
      ...e.results,
      outcomes: e.results.outcomes.filter((o) => claims.some((f) => f.endpoint === o.endpoint)),
    }
    editions.push({ ...e, editable: false, anchors, results })
  }
  const review = reviewAnswer(s, a)
  for (const col of review.pair?.columns ?? [])
    col.edition = editions.find((e) => e.id === col.edition.id)!
  return { editions, review }
}

export function recordShelf(a: PaperAnswer): Shelf {
  return {
    revision: a.revision,
    editions: a.record?.editions ?? [],
    history: [],
    archive: [],
    findings: [],
  }
}
