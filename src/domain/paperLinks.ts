import type { Anchor, PaperFields } from './paper'
import records from './crossref.json' with { type: 'json' }

export type Edition = {
  fingerprint?: string
  imported?: string
  results?: import('./paperClaims').Results
  extractionId: string
  id: string
  n: number
  name: string
  fields: PaperFields
  editable: boolean
  registration: string
  date: string
  anchors: Anchor[]
  truncated: boolean
}
export type Decision = 'link' | 'separate' | 'reset'
export type Review = {
  basis?: string
  event?: string
  library: string
  ids: [string, string]
  revisions: [number, number]
  stamps: [string, string]
  decision: Decision
  at: string
  editor: string
}
export type HistoryEntry = Omit<Review, 'stamps' | 'library'> & { current: boolean }

export function paperSignals(text: string) {
  // Also works on files imported before the paper shelf was introduced.
  const front = text
    .split('\n\n', 3)
    .join('\n')
    .split(/^(?:references|bibliography|参考文献|文献目录)\s*[:：]?\s*$/im)[0]
  const trials = new Set(front.toUpperCase().match(/\bNCT\d{8}\b/g))
  const dated = front.match(
    /(?:this version posted|published online)\s+((?:\d{1,2}\s+[a-z]+|[a-z]+\s+\d{1,2},?)\s+\d{4})/i,
  )
  const ts = dated ? Date.parse(dated[1].replace(/\s+/g, ' ') + ' UTC') : NaN
  return {
    registration: trials.size === 1 ? [...trials][0] : '',
    date: Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '',
  }
}
const clean = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
function tokens(s: string) {
  const words = clean(s).match(/\p{Script=Han}+|[\p{L}\d]+/gu) || []
  return new Set(
    words.flatMap((w) =>
      /^\p{Script=Han}/u.test(w) && w.length > 1
        ? Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2))
        : /^(the|of|and|a|in|with|to|on|an|for|or)$/.test(w)
          ? []
          : [w],
    ),
  )
}
function surname(s: string) {
  const parts =
    clean(s.split(/[,;，；、]/)[0])
      .replace(/\b(?:md|msc|phd|dr|prof)\b/g, '')
      .match(/[\p{L}’-]+/gu) || []
  return parts.filter((w) => w.length > 2 || /\p{Script=Han}/u.test(w)).at(-1) || ''
}
const doi = (e: Edition) => e.fields.doi.toLowerCase()
const registry = new Map(records.map((r) => [r.DOI, r.relation['is-preprint-of'].map((v) => v.id)]))
function registered(a: Edition, b: Edition) {
  return registry.get(doi(a))?.includes(doi(b)) ? doi(a) : ''
}
export function matchEditions(a: Edition, b: Edition) {
  const left = tokens(a.fields.title),
    right = tokens(b.fields.title)
  const shared = [...left].filter((w) => right.has(w)).length
  const similarity = (2 * shared) / Math.max(1, left.size + right.size)
  const author =
    !!surname(a.fields.authors) && surname(a.fields.authors) === surname(b.fields.authors)
  const trial = !!a.registration && a.registration === b.registration
  const conflict = !!a.registration && !!b.registration && !trial
  const source = registered(a, b) || registered(b, a)
  const same = !!doi(a) && doi(a) === doi(b)
  const proper =
    !!source &&
    (source === doi(a) ? a : b).fields.kind === '预印本' &&
    (source === doi(a) ? b : a).fields.kind === '正式版'
  const related = shared >= 3 && similarity >= 0.55
  const endpoints = new Set(a.results?.outcomes.map((o) => clean(o.endpoint)))
  const overlap = b.results?.outcomes.some((o) => endpoints.has(clean(o.endpoint)))
  const divergence = !!endpoints.size && !!b.results?.outcomes.length && !overlap
  const listed = !!a.imported && a.imported === b.imported && related && author && !conflict
  const auto = !divergence && proper && related && (trial || author) && !conflict
  const candidate = !!source || same || trial || (related && (author || similarity >= 0.75))
  const reasons = [
    listed && '两份原件指纹及题录与同一研究的导入清单相符',
    overlap && '提取到相同研究终点',
    divergence && '未提取到相同终点，请核验研究对象',
    source && 'Crossref 已登记预印本与正式版关系',
    source && !proper && '登记方向与发表类型不符，需核验',
    same && !listed && 'DOI 相同，请排查重复上传或同一稿件的修订',
    left.size && right.size
      ? '题名词项重合度 ' + Math.round(similarity * 100) + '%'
      : '题名信息不足',
    author && '首位作者姓名匹配',
    trial && '试验注册号一致 ' + a.registration,
    conflict && '试验注册号不同，请核对研究对象',
    !source && !same && '本地未收录该 DOI 关联',
  ].filter((r): r is string => !!r)
  return { auto, candidate, reasons, source, similarity, listed }
}
export const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort())
export function timeline(a: Edition, b: Edition) {
  return (
    (a.date || a.fields.year || '9999').localeCompare(b.date || b.fields.year || '9999') ||
    Number(b.fields.kind === '预印本') - Number(a.fields.kind === '预印本') ||
    a.id.localeCompare(b.id)
  )
}

// Group only visible editions. Negative decisions also constrain indirect paths.
export function groupStudies(editions: Edition[], history: HistoryEntry[]) {
  const reviews = new Map<string, HistoryEntry>()
  const group = new Map(editions.map((e) => [e.id, new Set([e.id])]))
  const blocked = new Set<string>()
  const byDoi = new Map<string, Edition[]>()
  for (const e of editions) {
    if (!doi(e)) continue
    const list = byDoi.get(doi(e)) || []
    list.push(e)
    byDoi.set(doi(e), list)
  }
  for (const h of history) {
    const key = pairKey(...h.ids)
    if (reviews.has(key)) continue
    reviews.set(key, h)
    if (!h.current || h.decision === 'separate') blocked.add(key)
  }
  function join(a: string, b: string) {
    const x = group.get(a),
      y = group.get(b)
    if (!x || !y || x === y) return
    for (const i of x) for (const j of y) if (blocked.has(pairKey(i, j))) return
    for (const id of y) {
      x.add(id)
      group.set(id, x)
    }
  }
  for (const h of reviews.values()) if (h.current && h.decision === 'link') join(...h.ids)
  const imported = editions.filter((e) => e.imported)
  for (const [i, a] of imported.entries())
    for (const b of imported.slice(i + 1)) if (matchEditions(a, b).listed) join(a.id, b.id)
  for (const [pre, targets] of registry) {
    const a = byDoi.get(pre)
    if (a?.length !== 1) continue
    for (const target of targets) {
      const b = byDoi.get(target)
      if (b?.length === 1 && matchEditions(a[0], b[0]).auto) join(a[0].id, b[0].id)
    }
  }
  const index = new Map(editions.map((e) => [e.id, e]))
  const works = [...new Set(group.values())].map((ids) => {
    const members = [...ids].map((id) => index.get(id)!).sort(timeline)
    return { id: members[0].id, editions: members }
  })
  function relation(a: Edition, b: Edition) {
    const evidence = matchEditions(a, b)
    const review = reviews.get(pairKey(a.id, b.id))
    const linked = group.has(a.id) && group.get(a.id) === group.get(b.id)
    const manual = review?.current && review.decision === 'link'
    const separated = review?.current && review.decision === 'separate'
    const stale = review && !review.current
    const ambiguous = [a, b].some((e) => (byDoi.get(doi(e))?.length || 0) > 1)
    if (ambiguous && !evidence.listed) evidence.reasons.push('库内存在重复 DOI，请人工核验')
    if (stale) evidence.reasons.push('文件修订或论文信息已变化，原决定已暂停')
    if (!linked && !separated && !stale && (manual || (evidence.auto && !ambiguous)))
      evidence.reasons.push('与组内其他排除决定冲突，请先复核相关关联')
    const label = linked
      ? manual
        ? '人工确认'
        : evidence.listed
          ? '导入关联'
          : evidence.auto && !ambiguous
            ? '自动关联'
            : '同组关联'
      : separated
        ? '已解除'
        : stale
          ? '需重新核验'
          : evidence.candidate || manual
            ? '待确认'
            : '未匹配'
    return { ...evidence, linked, label, review }
  }
  return { works, relation }
}
