import { available, effective, type Config, type ItemView, type LibraryView } from './knowledge'
import type { PaperRecord } from './paper'
import type { Version } from './documents'
import { papers } from './paperManifest'

export type IntakeIndex = {
  hashes: string[]
  latest: Record<
    string,
    { n: number; missing: boolean; receipt?: { count: number; attempt: string; at: string } }
  >
}
export function applyPaperOptions(record: PaperRecord, config?: Config) {
  // Preserve the original and detected fields for revision checks. Only the editable
  // proposal and evidence anchors for this extraction depend on template options.
  if (config?.paperKind === false) record.fields.kind = '待核验'
  if (config?.paperPages === false) record.anchors = []
  else if (config?.paperTables === false)
    record.anchors = record.anchors.filter(
      (a) =>
        !(/^(?:table|表)\s*\d/i.test(a.locator) || ['事件数/总数', 'RR/P'].includes(a.statistic)),
    )
  return record
}
type Index = NonNullable<Version['paperIndex']>
export const paperEdition = (p: Index) => p.edition || p.kind || '待核验'
export function matchesPaper(
  p: Index | undefined,
  query: { study: string; author: string; doi: string; edition: string },
) {
  const match = (v: string | undefined, term: string) =>
    !term.trim() || !!v?.toLowerCase().includes(term.trim().toLowerCase())
  return (
    (match(p?.topic, query.study) || match(p?.title, query.study)) &&
    match(p?.authors, query.author) &&
    match(p?.doi, query.doi) &&
    (!query.edition ||
      (!!p &&
        (paperEdition(p).includes(query.edition) || (!p.edition && p.kind === query.edition))))
  )
}
export function checkFingerprint(
  hash: string,
  library: readonly string[],
  pending: readonly string[],
) {
  if (library.includes(hash)) throw Error('已存在内容相同的论文 PDF，请移除重复文件')
  if (pending.includes(hash)) throw Error('同批论文内容重复，请移除重复文件')
}
export function paperState(lib: LibraryView, i: ItemView, index?: IntakeIndex) {
  const v = i.versions?.at(-1)
  if (!v || !available(lib, i)) return '缺件'
  const entry = index?.latest[i.id]
  if (entry?.n === v.n && entry.missing) return '原件缺失'
  if (v.stage === '处理失败')
    return v.reason?.startsWith('解析失败')
      ? '解析失败'
      : v.reason?.startsWith('发布失败')
        ? '发布失败'
        : '处理失败'
  if (i.republishRequired) return '已恢复，待重新发布'
  if (v.stage !== '处理完成' || !v.publishedAt) return '未发布'
  if (!effective(v)) return '未生效或已过期'
  return '已发布'
}
// The public manifest is only a checklist, never a source of published knowledge.
// topic and edition are populated together by indexPaper on an exact content match.
export function publicChecklist(lib: LibraryView, index?: IntakeIndex) {
  const candidates = lib.items.filter((i) => available(lib, i))
  return papers.map((p) => {
    const item = candidates.find((i) => {
      const m = i.versions?.at(-1)?.paperIndex
      return m?.topic === p.topic && m.edition === p.edition
    })
    return { ...p, item: item?.id, status: item ? paperState(lib, item, index) : '缺件' }
  })
}
