// Coordinates are fractions of the rendered page, not of the browser window.
export const editionKinds = ['待核验', '预印本', '正式版', '更正声明', '撤回声明'] as const
export type EditionKind = (typeof editionKinds)[number]
export type PaperFields = {
  title: string
  authors: string
  doi: string
  venue: string
  year: string
  kind: EditionKind
}
export type Rect = [number, number, number, number]
export type PaperLine = { text: string; box?: Rect; start: number }
export type PaperPage = { page: number; lines: PaperLine[] }
export type Anchor = {
  chunk?: boolean
  page: number
  start: number
  end: number
  box?: Rect
  excerpt: string
  section: string
  locator: string
  statistic: string
}
export type PaperRecord = {
  rowChecks?: {
    page: number
    start: number
    excerpt: string
    action: 'exclude' | 'restore' | 'correct'
    target?: number
    at: string
    editor: string
  }[]
  schema: 1
  extractionId: string
  extractedAt: string
  fingerprint: string
  detected: PaperFields
  fields: PaperFields
  pages: number
  emptyPages: number[]
  anchors: Anchor[]
  truncated: boolean
  edited?: string
}
export const doiPattern = /10\.\d{4,9}\/[-._;()/:a-z\d]+/i
export function paperError(f: PaperFields) {
  if (!editionKinds.includes(f.kind)) return '请选择发表类型'
  if (f.doi && (!doiPattern.test(f.doi) || f.doi.match(doiPattern)?.[0] !== f.doi))
    return '请填写完整 DOI，例如 10.1234/example'
  if (f.year && !/^(18|19|20)\d{2}$/.test(f.year)) return '年份应为四位数字'
  if ([f.title, f.authors, f.doi, f.venue].some((v) => typeof v !== 'string' || v.length > 1000))
    return '单项论文信息最多 1000 字符'
  return ''
}
export function pendingFields(f: PaperFields) {
  return [
    !f.title && '题名',
    !f.authors && '作者',
    !f.doi && 'DOI',
    !f.venue && '来源',
    !f.year && '年份',
    f.kind === '待核验' && '发表类型',
  ]
    .filter(Boolean)
    .join('、')
}
