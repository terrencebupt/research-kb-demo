import type { PaperRecord } from './paper'
import { paperSignals } from './paperLinks'
import { originals } from './paperSources'

// Only identify original bytes here. Bibliographic fields and evidence come from parsing the PDF.
export const papers = [
  {
    id: 'B.journal',
    name: 'aimr-0125.pdf',
    fingerprint: '76aed139243e7294ba879db8e1a7af3a538cf56bcff33be3fb817157e16dfb4d',
    topic: '穿心莲提取物',
    edition: '正式版',
  },
  {
    id: 'B.pre.v3',
    name: 'medRxiv-21259912-v3.pdf',
    fingerprint: '46c1cca557e7a6bd1973c6120e9aa3bdc9b66b30c808df24f4a6aca2d24b5650',
    topic: '穿心莲提取物',
    edition: '预印本 v3',
  },
  {
    id: 'B.notice.v2',
    name: 'medRxiv-21259912-v2.pdf',
    fingerprint: '460a55c3bb696693626c96a779408e4d87cfca9ec6c42f4eab9a9f76411a22aa',
    topic: '穿心莲提取物',
    edition: '撤回声明 v2',
  },
  {
    id: 'B.pre.v1',
    name: 'medRxiv-21259912-v1.pdf',
    fingerprint: '9b10e68940b982a4d17384fe8f1d612a406eff966cd70adcf0b75b2359b6bf55',
    topic: '穿心莲提取物',
    edition: '预印本 v1（已撤回）',
  },
  {
    id: 'A.journal',
    name: 'PMC8686571.pdf',
    fingerprint: 'b08cbe4a18ddcaca68b4d042cc86cfdb2e3a970d7bcb1818e812824e99f62af5',
    topic: '四药联合',
    edition: '正式版',
  },
  {
    id: 'A.pre.v1',
    name: 'medRxiv-21260085-v1.pdf',
    fingerprint: 'a6e6596c9a1cf9b97e899d005196ade4a170c9a6886e0d21f002ee9bff95d397',
    topic: '四药联合',
    edition: '预印本 v1',
  },
].filter((e) => Object.hasOwn(originals, e.id))
export const originalFor = (p?: PaperRecord) =>
  p && papers.find((e) => e.fingerprint === p.fingerprint)
export function indexPaper(p: PaperRecord, text: string) {
  const e = originalFor(p)
  const date = paperSignals(text).date || p.fields.year
  return {
    title: p.fields.title,
    authors: p.fields.authors,
    doi: p.fields.doi,
    kind: p.fields.kind,
    date,
    topic: e?.topic,
    edition: e?.edition,
    pages: p.pages,
  }
}
