import type { EditionKind, PaperLine, PaperPage, Rect, Anchor, PaperRecord } from './paper'
import { doiPattern } from './paper'
type Word = { str: string; transform: number[]; height: number; width: number; hasEOL?: boolean }
export type PageGeometry = {
  width: number
  height: number
  convertToViewportPoint(x: number, y: number): number[]
}
const tidy = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/\p{Cc}/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
export function pageLines(
  page: number,
  items: (Word | { type: string })[],
  view: PageGeometry,
): PaperPage {
  const lines: PaperLine[] = []
  let line = '',
    start = 0,
    box: Rect | undefined
  let prevY = NaN,
    prevRight = 0
  function flush() {
    if (line) {
      lines.push({ text: line, start, box })
      start += line.length + 1
    }
    box = undefined
    line = ''
  }
  for (const item of items) {
    if (!('str' in item)) continue
    const text = tidy(item.str)
    if (text) {
      const [a, b, c, d, x, y] = item.transform
      const [left, base] = view.convertToViewportPoint(x, y)
      const [right, top] = view.convertToViewportPoint(x + item.width, y + item.height)
      // Do not join columns if PDF.js has omitted the newline.
      if (
        line &&
        (Math.abs(base - prevY) > Math.max(2, item.height * 0.45) ||
          left < prevRight - 12 ||
          left - prevRight > view.width * 0.22)
      )
        flush()
      const gap = left - prevRight
      const join = line && gap < 1 && /[\p{L}\d.]$/u.test(line) && /^[\p{L}\d]/u.test(text)
      line += (line && !join ? ' ' : '') + text
      prevY = base
      prevRight = right
      if (
        !b &&
        !c &&
        a > 0 &&
        d > 0 &&
        left >= 0 &&
        right > left &&
        base > top &&
        top >= 0 &&
        right <= view.width &&
        base <= view.height
      ) {
        const x1 = left / view.width,
          y1 = top / view.height,
          x2 = right / view.width,
          y2 = base / view.height
        box = box
          ? [Math.min(box[0], x1), Math.min(box[1], y1), Math.max(box[2], x2), Math.max(box[3], y2)]
          : [x1, y1, x2, y2]
      }
    }
    if (item.hasEOL) flush()
  }
  flush()
  return { page, lines }
}
export function pageBody(p: PaperPage) {
  return p.lines.map((l) => l.text).join('\n')
}
const refHeading = /^(?:references|bibliography|参考文献|文献目录)\s*[:：]?$/i
const sections =
  /^(?:\d+(?:\.\d+)*\.?\s*)?(abstract|summary|findings|results?|interpretation|conclusions?|discussion|methods?|background|introduction|摘要|方法|结果|结论|讨论|引言)(?=$|[.：:。\s])/i
const loc = /^(?:table|figure|fig\.?|表|图)\s*\d+[a-z]?/i
const stat =
  /(?:\b(?:a?HR|a?RD|RR|CI|p[- ]?value)\b|\bp\s*[=<>≤≥]|95\s*%\s*CI|风险比|风险差|置信区间)/i
const yearOf = (text: string) => text.match(/\b(?:18|19|20)\d{2}\b/)?.[0] ?? ''
export function parsePaper(
  pages: PaperPage[],
  info: Record<string, unknown>,
  fingerprint: string,
): PaperRecord {
  const front = pages
    .slice(0, 3)
    .map(pageBody)
    .join('\n')
    .split(/^(?:references|参考文献|bibliography|文献目录)\s*[:：]?\s*$/im)[0]
    .slice(0, 12000)
  const subject = tidy(info.Subject)
  const source = tidy(info.doi || info.DOI)
  const findDOI = (s: string) => s.match(doiPattern)?.[0]?.replace(/[.,;:]+$/, '') || ''
  const labeled = front.match(/(?:doi[:\s]+|doi\.org\/)\s*(10\.\d{4,9}\/[^\s]+)/i)
  const doi =
    findDOI(source) ||
    findDOI(subject) ||
    findDOI(labeled?.[1] || '') ||
    findDOI(front.slice(0, 1500))
  const explicit = (r: RegExp) => tidy(front.match(r)?.[1])
  const byline = explicit(/^(?:authors?|作者)\s*[:：]\s*(.+)$/im)
  const header = front.slice(0, 2600)
  const marked = explicit(/^(?:title|标题|题名)\s*[:：]\s*(.+)$/im)
  const embedded = tidy(info.Title)
  const first = pages[0]?.lines.find(
    (l) =>
      l.text.length >= 12 &&
      !/doi|license|copyright|rights reserved|^https?:|preprint|^since january|^author/i.test(
        l.text,
      ),
  )
  const title =
    marked ||
    (!/^(?:untitled|unknown|microsoft word|document\d*)\b/i.test(embedded) &&
    !embedded.toLowerCase().endsWith('.pdf')
      ? embedded
      : '') ||
    first?.text ||
    ''
  // Some repositories stamp the posting date and repository at the bottom of page one.
  const cover = pages[0]
    ? pageBody(pages[0]).split(/^(?:references|bibliography|参考文献|文献目录)\s*[:：]?\s*$/im)[0]
    : ''
  const stamp = cover.match(/\b(medrxiv|biorxiv|arxiv)\s+preprint\b/im)
  const afterTitle = tidy(cover).split(title)[1]?.trim() || ''
  const firstAuthor = tidy(cover.replace(/^\d+$/gm, ''))
    .split(title)[1]
    ?.trim()
    .match(/^([\p{Lu}][\p{L}'’-]+ [\p{Lu}][\p{L}'’-]+)\s+[a-z]\s*,/u)?.[1]
  const lead = afterTitle.match(/^([\p{Lu}][\p{L}'’-]{1,50} [A-Z]{1,4})\s+\d+\s*,/u)?.[1]
  const pre = stamp?.[1] || header.match(/\b(medrxiv|biorxiv|arxiv)\b/i)?.[1]
  const journal =
    explicit(/^(?:journal|期刊|来源)\s*[:：]\s*(.+)$/im) ||
    tidy(subject.match(/^([^,]{2,100}),\s*\d/)?.[1])
  const citationVenue =
    /^Volume \d+ . Issue \d+/im.test(front) && /^Published:/im.test(front)
      ? explicit(/^([A-Z][A-Za-z &,-]{5,90}) \d+ \(\d{4}\):/m)
      : ''
  const venue = pre || journal || citationVenue
  const year =
    yearOf((stamp && cover.match(/this version posted .{1,40}/i)?.[0]) || '') ||
    yearOf(subject) ||
    yearOf(explicit(/^(?:year|年份|published|发表日期)\s*[:：]\s*(.+)$/im)) ||
    yearOf(
      header.match(/(?:posted|published|available online|©|copyright|发表时间).{0,50}/i)?.[0] || '',
    )
  let kind: EditionKind = '待核验'
  if (/\b(?:authors have withdrawn this manuscript|this article has been retracted)\b/i.test(cover))
    kind = '撤回声明'
  else if (/^(?:retraction|withdrawal notice|撤回声明|撤稿声明)/i.test(title)) kind = '撤回声明'
  else if (/^(?:erratum|corrigendum|correction:|更正声明)/i.test(title)) kind = '更正声明'
  else if (pre || /\bpreprint\b|预印本/i.test(header)) kind = '预印本'
  else if (journal || citationVenue || /published online|version of record|正式版/i.test(header))
    kind = '正式版'
  const detected = {
    title: title.slice(0, 1000),
    authors: (byline || firstAuthor || tidy(info.Author) || lead || '').slice(0, 1000),
    venue: venue.slice(0, 1000),
    year,
    doi: doi.slice(0, 1000),
    kind,
  }
  const anchors: Anchor[] = []
  let section = '',
    truncated = false
  let references = false
  outer: for (const page of pages) {
    let table = '',
      hasP = false
    const below =
      page.lines.some((l) => /^Characteristics$/i.test(l.text)) ||
      page.lines.some(
        (l) =>
          /^Table \d+:/.test(l.text) &&
          l.start > 0 &&
          page.lines.some((h) => h.start < l.start && /p[- ]value/i.test(h.text)),
      )
    for (const [idx, line] of page.lines.entries()) {
      const { text, start, box } = line
      if (refHeading.test(text)) {
        references = true
        section = table = ''
        hasP = false
        continue
      }
      const label = text.match(loc)?.[0] || ''
      if (references && !label && !/^(?:appendix\b|附录)/i.test(text)) continue
      references = false
      if (label) {
        hasP = false
        table = /^(table|表)/i.test(label) ? label : ''
        section = ''
      }
      if (table && /\(\s*N\s*=\s*\d+\)/i.test(text)) section = text.slice(0, 120)
      const row = table && /\d+\s*\/\s*\d+\s*\(\d/.test(text)
      if (table && /\bp[- ]?value\b/i.test(text)) hasP = true
      const pRow =
        hasP && /\d+\*?\s*\([\d.]+%?\)\s+\d+\*?\s*\([\d.]+%?\)\s+[01]\.\d+\s*$/.test(text)
      const riskTable =
        /^\d+[- ]day mortality\s+\d+\s*\([\d.]+%\)\s+\d+\s*\([\d.]+%\)/i.test(text) &&
        page.lines
          .slice(Math.max(0, idx - 3), idx)
          .some((h) => /RR \(95% CI\) p value/i.test(h.text))
      const caption =
        (pRow && below) || riskTable
          ? page.lines
              .slice(idx + 1)
              .find((h) => /^Table \d+:/i.test(h.text))
              ?.text.match(loc)?.[0]
          : ''
      const notice =
        /^(?:WITHDRAWN|RETRACTED)$|authors have withdrawn this manuscript|this article has been retracted|error of statistical analysis/i.test(
          text,
        )
      const heading = text.match(sections)?.[1]
      if (heading) section = heading
      const locator = label || caption || (row || pRow ? table : notice ? '撤回标记' : '')
      const statistic = riskTable
        ? 'RR/P'
        : text.match(stat)?.[0] ||
          text.match(/\bOR\b/)?.[0] ||
          (row ? '事件数/总数' : pRow ? 'P' : '')
      if (
        !heading &&
        !locator &&
        !statistic &&
        !/^(conclusions?|findings|interpretation|结论)$/i.test(section)
      )
        continue
      if (anchors.length >= 400) {
        truncated = true
        break outer
      }
      const excerpt = text.slice(0, 700)
      anchors.push({
        page: page.page,
        start,
        end: start + excerpt.length,
        box,
        excerpt,
        section,
        locator,
        statistic,
      })
    }
  }
  return {
    schema: 1,
    extractionId: crypto.randomUUID(),
    extractedAt: new Date().toISOString(),
    fingerprint,
    detected,
    fields: { ...detected },
    pages: pages.length,
    emptyPages: pages.filter((p) => !p.lines.length).map((p) => p.page),
    anchors,
    truncated,
  }
}
