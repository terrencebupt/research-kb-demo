import type { Anchor, PaperLine, PaperRecord } from './paper'
import type { Part, Version } from './documents'

export interface PaperPosition {
  item: string
  revision: number
  extraction: string
  fingerprint: string
  page: number
  start: number
  end: number
}

export function locateParts(
  parts: Part[],
  item: string,
  version: Version,
  record: PaperRecord,
  source: string,
) {
  const pages = source.split('\n\n')
  return parts.map((part) => {
    const { page, text } = part
    const clean: Part = { page, text }
    if (
      version.config?.paperPages === false ||
      !text ||
      page < 1 ||
      page > record.pages ||
      pages.length !== record.pages ||
      !record.fingerprint ||
      !record.extractionId
    )
      return clean
    const body = pages[page - 1]
    if (!body) return clean
    // Legacy records have no offsets. Backfill only a unique exact match on that page.
    const start = part.offset ?? part.position?.start ?? body.indexOf(text)
    if (
      start < 0 ||
      body.slice(start, start + text.length) !== text ||
      (part.offset === undefined && !part.position && body.lastIndexOf(text) !== start)
    )
      return clean
    const end = start + text.length
    return {
      ...clean,
      position: {
        item,
        revision: version.n,
        extraction: record.extractionId,
        fingerprint: record.fingerprint,
        page,
        start,
        end,
      },
    }
  })
}
export function chunkTarget(library: string, item: string, v: Version, part: Part, i: number) {
  const p = part.position
  if (
    !p ||
    p.item !== item ||
    p.revision !== v.n ||
    p.page !== part.page ||
    p.end - p.start !== part.text.length ||
    p.start < 0 ||
    !p.fingerprint ||
    !p.extraction
  )
    return
  return (
    '/knowledge/' +
    library +
    '/' +
    item +
    '/preview?' +
    new URLSearchParams({
      v: String(p.revision),
      page: String(p.page),
      chunk: String(i + 1),
      offset: String(p.start),
      extraction: p.extraction,
      fingerprint: p.fingerprint,
    })
  )
}
type Params = Record<string, unknown>
export function resolvePosition(
  query: Params,
  item: string,
  v: Version,
  live: number | undefined,
  paper: PaperRecord | undefined,
  parts: Part[],
) {
  const number = (k: string) =>
    typeof query[k] === 'string' && /^(0|[1-9]\d*)$/.test(query[k]) ? Number(query[k]) : -1
  if (!paper || number('v') !== v.n || live !== v.n || !v.publishedAt)
    throw Error('所引文件修订已变更或未发布，无法核对原文')
  const page = number('page')
  if (
    v.config?.paperPages === false ||
    page < 1 ||
    page > paper.pages ||
    paper.emptyPages.includes(page)
  )
    throw Error('缺少有效来源页，无法精确定位')
  if (
    query.extraction !== paper.extractionId ||
    (query.fingerprint !== undefined && query.fingerprint !== paper.fingerprint)
  )
    throw Error('抽取批次或文件指纹已变化，无法核对原文')
  if (query.chunk !== undefined) {
    const part = parts[number('chunk') - 1],
      p = part?.position
    if (
      query.anchor !== undefined ||
      !p ||
      p.item !== item ||
      p.revision !== v.n ||
      p.page !== page ||
      p.start !== number('offset') ||
      p.extraction !== paper.extractionId ||
      p.fingerprint !== query.fingerprint ||
      p.end !== p.start + part.text.length
    )
      throw Error('切片缺失或偏移已变化，无法定位')
    return {
      page,
      start: p.start,
      end: p.end,
      excerpt: part.text,
      locator: '切片 #' + query.chunk,
      section: '',
      statistic: '',
      chunk: true,
    } satisfies Anchor
  }
  const rows = paper.anchors.filter((a) => a.page === page && a.start === number('anchor'))
  if (rows.length !== 1 || !rows[0].excerpt || query.offset !== undefined)
    throw Error('原文行不存在或不唯一，无法定位')
  const review = paper.rowChecks?.find(
    (r) => r.start === rows[0].start && r.page === page && r.excerpt === rows[0].excerpt,
  )
  if (review && review.action !== 'restore') throw Error('该原文行已排除或更正，无法沿用旧落点')
  return rows[0]
}

// Match the exact text from the saved offset before highlighting the first line.
export function chunkBox(a: Anchor, lines: PaperLine[]) {
  const body = lines.map((l) => l.text).join('\n')
  if (!a.excerpt || a.start < 0 || body.slice(a.start, a.end) !== a.excerpt) return
  return lines.find((l) => l.start <= a.start && a.start < l.start + l.text.length)?.box
}
