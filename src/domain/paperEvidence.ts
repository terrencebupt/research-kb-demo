import type { Claim } from './paperQA'
import type { Edition } from './paperLinks'
import type { Anchor, PaperLine, PaperRecord, Rect } from './paper'

export async function fingerprintOf(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
}
export function evidenceRow(e: Edition, f: Claim, revision: number) {
  const x = f.source,
    a = e.anchors[x.index]
  if (
    x.item !== e.id ||
    x.v !== e.n ||
    (x.anchorStart !== undefined && x.anchorStart !== a?.start) ||
    (x.fingerprint !== undefined && x.fingerprint !== e.fingerprint) ||
    x.paperRevision !== revision ||
    !a ||
    x.page !== a.page
  )
    return
  if (f.metric === '撤回')
    return [e.results?.reason, e.results?.withdrawal].some(
      (r) => r?.start === a.start && r.page === a.page,
    ) && x.quote === a.excerpt
      ? a
      : undefined
  const match = e.results?.outcomes.find(
    (o) =>
      o.endpoint === f.endpoint &&
      (f.metric === 'count'
        ? JSON.stringify(o.counts) === JSON.stringify(f.value) &&
          x.quote === a.excerpt &&
          (o.estimates.some((v) => v.anchor.page === a.page && v.anchor.start === a.start) ||
            (o.estimates.some((v) => v.anchor.page === a.page) &&
              a.excerpt.includes(o.control) &&
              a.excerpt.includes(o.counts[1])))
        : o.estimates.some(
            (v) =>
              v.anchor.start === a.start &&
              v.anchor.page === a.page &&
              v.metric === f.metric &&
              v.quote === x.quote &&
              JSON.stringify([v.value, ...(v.ci || [])]) === JSON.stringify(f.value),
          )),
  )
  return match ? a : undefined
}
export function checkRecord(e: Edition, a: Anchor, p?: PaperRecord) {
  if (
    !p ||
    p.extractionId !== e.extractionId ||
    p.fingerprint !== e.fingerprint ||
    !p.anchors.some((r) => r.page === a.page && r.start === a.start && r.excerpt === a.excerpt)
  )
    throw Error('该文件已重新解析或修订，请重新提问。')
}
export async function checkOriginal(blob: Blob, expected?: string) {
  if (!expected || !blob.size || (await fingerprintOf(await blob.arrayBuffer())) !== expected)
    throw Error('文件与所引版本不匹配，已停止定位。请选择同一版本的原件。')
  return blob
}
export function focusBox(row: Anchor, lines: PaperLine[]): Rect | undefined {
  const hit = lines.find((line) => line.start === row.start)
  if (!hit?.box || !row.box || !hit.text.includes(row.excerpt)) return
  if (
    !hit.box.every(
      (n, i) => Number.isFinite(n) && n >= 0 && n <= 1 && Math.abs(n - row.box![i]) < 0.003,
    )
  )
    return
  const [x, y, r, b] = hit.box
  if (x < r && y < b) return hit.box
}
