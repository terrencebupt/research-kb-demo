import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { askPreset, openPreset, presetName, presetId } from '../../src/application/researchPreset'
import { reviewAnswer } from '../../src/domain/paperReview'
import { evidenceRow, checkOriginal, focusBox } from '../../src/domain/paperEvidence'
import { pageLines } from '../../src/domain/paperExtraction'
import { bench, trialInput } from '../../src/domain/paperBench'

const b = '穿心莲提取物能显著降低肺炎发生率吗？'
function review(question: string, s = openPreset()) {
  return reviewAnswer(s, askPreset(s, { question }))
}
it('仅比较本轮回答的指标，区分显著性变化、统计口径变化、事件数相同及结果一致', () => {
  const pair = review(b)
  expect(pair.heading).toBe('显著性变化')
  expect(pair.withdrawal?.source.item).toBe('B.notice.v2')
  expect(
    pair.pair?.columns.map((c) => [c.edition.id, c.claims[0].value, c.claims[0].source.page]),
  ).toEqual(
    expect.arrayContaining([
      ['B.pre.v1', [0.039], 12],
      ['B.journal', [0.112], 3],
    ]),
  )
  expect(review('四药联合治疗能显著降低28天死亡率吗？').heading).toBe('统计口径变化')
  expect(review('预印本和正式版的死亡人数变了吗？').heading).toBe('事件数一致')
  expect(review('两版 CRP 的结果变了吗？').heading).toBe('结果一致')
})
it('撤回仅限所引稿件，单版本、误报和追问不强行生成双版差异', () => {
  const v1 = review('只看穿心莲预印本的肺炎发生率')
  expect(v1.old).toBe(true)
  expect(v1.pair).toBeUndefined()
  expect(review('只看修订版预印本的肺炎发生率').old).toBe(false)
  const s = openPreset(),
    previous = askPreset(s, { question: b }).scope
  const a = askPreset(s, { question: '所以正式版的 P 值是 0.039，对吗？', previous })
  expect(reviewAnswer(s, a).heading).toBe('引用版本有误')
  expect(
    askPreset(s, { question: '那只看最早的预印本呢？', previous }).basis?.inherited,
  ).toBeTruthy()
  for (const f of s.findings) f.status = '已忽略'
  expect(review(b, s).pair).toBeUndefined()
})
it('治理证据不足、版本失效时不可沿用完整材料的告警', () => {
  const s = openPreset()
  const a = askPreset(s, { question: b })
  expect(reviewAnswer(s, { ...a, revision: a.revision + 1 }).pair).toBeUndefined()
  for (const f of s.findings) f.status = '证据不足'
  expect(review(b, s).heading).toBe('证据不足')
})
it('回归集中所有引用匹配对应版本、指标、原句与页码', () => {
  let n = 0
  const s = openPreset()
  for (const c of bench) {
    const { shelf, q } = trialInput(s, presetName, presetId, c, false)
    const a = askPreset(shelf, q)
    const card = reviewAnswer(shelf, a)
    if (a.basis?.partial || !a.facts.length) expect(card.pair).toBeUndefined()
    for (const f of a.facts) {
      const e = shelf.editions.find((e) => e.id === f.source.item)!
      expect(evidenceRow(e, f, shelf.revision), c.question + f.id).toBeDefined()
      n++
    }
  }
  expect(n).toBe(147)
})
it('拒绝错误文件、错页、错数及失效版本，缺少坐标时不高亮', async () => {
  const shelf = openPreset(),
    a = askPreset(shelf, { question: b })
  const f = a.facts[0],
    e = shelf.editions.find((e) => e.id === f.source.item)!
  const row = evidenceRow(e, f, shelf.revision)!
  expect(evidenceRow(e, f, shelf.revision + 1)).toBeUndefined()
  expect(evidenceRow(e, { ...f, value: [0.039] }, shelf.revision)).toBeUndefined()
  expect(
    evidenceRow(e, { ...f, source: { ...f.source, page: 12 } }, shelf.revision),
  ).toBeUndefined()
  expect(focusBox({ ...row, box: undefined }, [])).toBeUndefined()
  await expect(checkOriginal(new Blob(['other']), e.fingerprint)).rejects.toThrow(/不匹配/)
})
if (process.env.AIS_P6_DIR)
  it('六份原件逐一校验指纹，用渲染器复核全部锚点', async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    let hits = 0,
      skipped = 0
    for (const e of openPreset().editions) {
      const bytes = new Uint8Array(await readFile(join(process.env.AIS_P6_DIR!, e.name)))
      await checkOriginal(new Blob([bytes]), e.fingerprint)
      const task = getDocument({ data: bytes, verbosity: 0 })
      try {
        const doc = await task.promise
        for (const a of e.anchors) {
          const p = await doc.getPage(a.page),
            content = await p.getTextContent()
          const lines = pageLines(a.page, content.items, p.getViewport({ scale: 1 })).lines
          if (!a.box) {
            expect(focusBox(a, lines)).toBeUndefined()
            skipped++
            continue
          }
          expect(focusBox(a, lines), e.name + ' ' + a.excerpt).toBeDefined()
          expect(focusBox({ ...a, excerpt: 'wrong' }, lines)).toBeUndefined()
          expect(focusBox({ ...a, box: [0, 0, 1, 1] }, lines)).toBeUndefined()
          hits++
        }
      } finally {
        await task.destroy()
      }
    }
    expect([hits, skipped]).toEqual([19, 1])
  })
