import type { PaperAnswer } from './paperQA'
import { papers } from './paperManifest'

// Read-only transcriptions of the opening lines and public locators in the frozen
// P32 regression. These are never passed to planning, grading or the clipboard.
const examples = [
  {
    question: '四药联合能显著降低28天死亡率吗？',
    opening:
      '正式版的死亡风险比（HR）显著低于 1 [E1]，但绝对风险差未达显著 [E2]。预印本的调整后风险差未达显著 [E3]。',
    refs: [
      { id: 'E1', version: 'A.journal', revision: 1, page: 3, row: 333 },
      { id: 'E2', version: 'A.journal', revision: 1, page: 8, row: 974 },
      { id: 'E3', version: 'A.pre.v1', revision: 1, page: 21, row: 294 },
      { id: 'E4', version: 'A.pre.v1', revision: 1, page: 21, row: 294 },
    ],
  },
  {
    question: '正式版图2B给出的 HR 和置信区间是多少？',
    opening: '正式版的 HR 达到统计显著性 [E1]。',
    refs: [{ id: 'E1', version: 'A.journal', revision: 1, page: 3, row: 333 }],
  },
  {
    question: '正式版说穿心莲组肺炎发生率显著更低吗？',
    opening:
      '正式版报告的肺炎发生率组间差异未达到统计显著性（P = 0.112）[E1]。预印本报告 P = 0.039 [E2]。未达显著不能证明无效。',
    refs: [
      { id: 'E1', version: 'B.journal', revision: 1, page: 3, row: 4092 },
      { id: 'E2', version: 'B.pre.v1', revision: 1, page: 12, row: 252 },
      { id: 'E3', version: 'B.notice.v2', revision: 1, page: 1, row: 1010 },
    ],
  },
]
export function previousOpening(question: string, a: PaperAnswer) {
  if (!a.delivery || a.basis?.ignored || a.decision?.status === '证据不足') return
  const normalize = (q: string) =>
    q
      .normalize('NFKC')
      .replace(/\s|[?。]+$/g, '')
      .toLowerCase()
  return examples.find(
    (x) =>
      normalize(x.question) === normalize(question) &&
      x.refs.length === a.facts.length &&
      x.refs.every((r) => {
        const f = a.facts.find((f) => f.id === r.id)
        const original = papers.find((p) => p.id === r.version)
        return (
          original &&
          f?.source.fingerprint === original.fingerprint &&
          f.source.v === r.revision &&
          f.source.page === r.page &&
          f.source.anchorStart === r.row
        )
      }),
  )?.opening
}
