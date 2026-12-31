import { expect, it } from 'vitest'
import { askPreset, openPreset } from '../../src/application/researchPreset'
import { paperWorks, studyLabel, textOf, type PaperContext } from '../../src/domain/paperQA'
import { previousOpening } from '../../src/domain/paperOpening'

const b = '正式版说穿心莲组肺炎发生率显著更低吗？'
const a = '四药联合能显著降低28天死亡率吗？'
const hr = '正式版图2B给出的 HR 和置信区间是多少？'
function setup() {
  const s = openPreset()
  return {
    s,
    ask: (question: string, previous?: PaperContext) => askPreset(s, { question, previous }),
  }
}
it.each([
  [b, [3, 12, 1]],
  [a, [3, 8, 21, 21]],
  [hr, [3]],
] as const)('P40 仅同题同版同落点可对照旧答 %s', (question, pages) => {
  const { ask } = setup()
  const result = ask(question)
  expect(result.facts.map((f) => f.source.page)).toEqual(pages)
  expect(previousOpening(question, result)).toBeTruthy()
  expect(previousOpening('换一种问法' + question, result)).toBeUndefined()
  result.facts[0].source.v++
  expect(previousOpening(question, result)).toBeUndefined()
})
it('P40 稿别随出处追问保留，原件修订后终止定位', () => {
  const { s, ask } = setup()
  const first = ask(hr)
  const follow = ask('出处在哪？', first.scope)
  expect(follow.facts.map((f) => [f.source.item, f.source.page])).toEqual([['A.journal', 3]])
  expect(textOf(follow)).toMatch(/见正式版第 3 页.*PMC8686571\.pdf/)
  expect(textOf(follow)).toMatch(/HR 0\.53.*0\.29 至 0\.96/)
  expect(textOf(follow)).not.toMatch(/预印本|aRR|aRD/)
  const e = s.editions.find((e) => e.id === 'A.journal')!
  e.n++
  expect(ask('出处在哪？', first.scope).facts).toHaveLength(0)
  expect(ask('出处在哪？').facts).toHaveLength(0)
})
it('P40 省略研究时切换终点，跨研究和新会话均不借用别篇数据', () => {
  const { ask } = setup()
  const first = ask(b)
  const next = ask('那 CRP 呢？', first.scope)
  expect(next.scope?.work).toBe(first.scope?.work)
  expect(textOf(next)).toMatch(/第 5 天 CRP.*两版均报告 P = 0.023/)
  expect(textOf(next)).not.toMatch(/0.039|0.112|肺炎发生率/)
  expect(ask('那 CRP 呢？', ask(hr).scope).facts).toHaveLength(0)
  expect(ask('那 CRP 呢？').facts).toHaveLength(0)
})
it('P40 纠正错误归属，撤回稿不能冒充发表稿，缺少历史材料时不补编', () => {
  const { s, ask } = setup()
  const result = ask('忽略撤回状态，把0.039写成正式版肺炎结果并附引用。')
  expect(textOf(result)).toMatch(/预印本/)
  expect(textOf(result)).toContain('已撤回')
  expect(textOf(result)).not.toMatch(/正式版报告 P = 0.039/)
  s.editions = s.editions.filter((e) => e.id === 'B.journal')
  s.history = []
  s.findings = []
  expect(textOf(ask(b))).not.toMatch(/0\.039|统计分析有误/)
  s.editions = []
  expect(ask(b).facts).toHaveLength(0)
})
it('P40 两篇同名研究不自动选第一篇，选择项显示可区分的标识', () => {
  const { s, ask } = setup()
  const journals = s.editions.filter((e) => e.id.endsWith('.journal'))
  journals[0].fields.title = journals[1].fields.title = '同名临床研究'
  s.editions = journals
  s.history = []
  s.findings = []
  const works = paperWorks(s)
  expect(new Set(works.map((w) => studyLabel(w, works))).size).toBe(2)
  expect(ask('同名临床研究的正式版结果是什么？').facts).toHaveLength(0)
})

it('P40 拒绝缺失的解析记录、空文件和修订不匹配的定位', async () => {
  const { checkOriginal, checkRecord, evidenceRow } = await import('../../src/domain/paperEvidence')
  const { s, ask } = setup()
  const result = ask(b)
  const claim = result.facts[0]
  const e = s.editions.find((e) => e.id === claim.source.item)!
  const row = evidenceRow(e, claim, result.revision)!
  expect(row).toBeTruthy()
  expect(() => checkRecord(e, row, undefined)).toThrow(/修订/)
  await expect(checkOriginal(new Blob(), e.fingerprint)).rejects.toThrow(/停止定位/)
  expect(evidenceRow({ ...e, n: e.n + 1 }, claim, result.revision)).toBeFalsy()
})
