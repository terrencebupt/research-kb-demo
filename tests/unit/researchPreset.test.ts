import { expect, it } from 'vitest'
import {
  openPreset,
  askPreset,
  originals,
  presetId,
  presetName,
} from '../../src/application/researchPreset'
import { paperWorks, planPaper } from '../../src/domain/paperQA'
import { bench, judge, totals, trialInput, editionId } from '../../src/domain/paperBench'
it('公开示范库包含六个与原件指纹一致的版本，复核不授予编辑权限', () => {
  const s = openPreset()
  expect(
    paperWorks(s)
      .map((w) => w.editions.length)
      .sort(),
  ).toEqual([2, 4])
  expect(s.history.filter((h) => h.current)).toHaveLength(3)
  expect(s.editions.every((e) => editionId(e) === e.id && originals[e.id] && !e.editable)).toBe(
    true,
  )
  expect(s.findings.every((f) => !f.people.length && !f.actions.length)).toBe(true)
  s.editions.splice(0)
  expect(openPreset().editions).toHaveLength(6)
})
it('使用入库的同一规划器和冻结标注验证示范库，逐一检查外链页码', () => {
  const s = openPreset()
  const rows = bench.map((c) => {
    const { q, shelf } = trialInput(s, presetName, presetId, c, false)
    const a = planPaper(shelf, presetName, q)
    const demo = askPreset(shelf, q)
    expect(demo.summary).toBe(a.summary)
    expect(demo.facts.map((f) => f.source.path)).toEqual(
      a.facts.map((f) => originals[f.source.item] + '#page=' + f.source.page),
    )
    return judge(shelf, c, a)
  })
  expect(rows.filter((r) => !r.pass).map((r) => r.id)).toEqual(['A01'])
  expect(totals(rows)).toMatchObject({ n: 70, covered: 137, wrong: 0, landed: 147, links: 147 })
})
it('输入长度与缺失范围被限制', () => {
  const s = openPreset()
  for (const question of [' ', 'x'.repeat(501)]) expect(() => askPreset(s, { question })).toThrow()
  expect(askPreset(s, { question: '只看预印本', work: 'unknown' }).facts).toHaveLength(0)
})
