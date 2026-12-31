import { expect, it } from 'vitest'
import { openPreset, presetId } from '../../src/application/researchPreset'
import { editionId } from '../../src/domain/paperBench'
import { planPaper, textOf } from '../../src/domain/paperQA'
import { beginExecution } from '../../src/domain/paperExecution'
import { bounded, captureOf, Retrieval, safeText } from '../../src/domain/retrievalTrace'
import { GeneralRetrieval } from '../../src/domain/generalRetrieval'
import { defaults, type Turn, type Source } from '../../src/domain/agents'

function isolated(change?: 'missing' | 'invalid') {
  const shelf = openPreset()
  const e = shelf.editions.find((x) => editionId(x) === 'B.journal')!
  shelf.editions = [e]
  shelf.history = []
  shelf.findings = []
  const o = e.results!.outcomes.find((x) => /pneumonia/i.test(x.endpoint))!
  const p = o.estimates.find((x) => x.metric === 'P')!
  if (change === 'missing') o.estimates = o.estimates.filter((x) => x !== p)
  if (change === 'invalid') p.value = 2
  const answer = planPaper(shelf, '隔离副本', {
    library: presetId,
    remote: false,
    question: '只核对正式版穿心莲肺炎发生率的 P 值',
  })
  const e1 = beginExecution(answer, '调试')
  const trace = captureOf(e1)!.freeze(e1)
  return { answer, trace }
}
it('P43 同一正式版行连续出现在 04–08，召回缺行和筛选淘汰可产生相同回答', () => {
  const base = isolated()
  const missing = isolated('missing'),
    invalid = isolated('invalid')
  const id = base.trace.nodes[7].output[0].id
  expect(base.trace.evidence[id]).toMatchObject({ edition: '正式版', metric: 'P' })
  expect(base.trace.nodes.slice(3).every((n) => n.output.some((x) => x.id === id))).toBe(true)
  expect(base.trace.nodes[7].output[0]).toMatchObject({
    claim: 'E1',
    excerpt: base.answer.facts[0].source.quote,
  })
  expect(textOf(missing.answer)).toBe(textOf(invalid.answer))
  expect(missing.answer.facts).toHaveLength(0)
  expect(missing.trace.nodes[3].output.some((x) => x.id === id)).toBe(false)
  expect(invalid.trace.nodes[3].output.some((x) => x.id === id)).toBe(true)
  expect(invalid.trace.evidence[id].statistic).toBe('2')
  expect(base.trace.evidence[id].statistic).toBe('0.112')
  expect(invalid.trace.nodes[6].excluded.find((x) => x.id === id)?.reason).toContain('统计量')
  expect(invalid.trace.nodes[7].output).toEqual([])
  expect(isolated().answer.facts).toEqual(base.answer.facts)
})
it('P43 节点按实际时间、依赖和尝试编号冻结，中断不冒充空命中', () => {
  const { trace, answer } = isolated()
  trace.nodes.forEach((n, i) => {
    expect(n.started).toBeLessThanOrEqual(n.ended)
    expect(n.ms).toBeGreaterThanOrEqual(0)
    expect(n.parents).toEqual(i ? [trace.nodes[i - 1].id] : [])
  })
  const e = beginExecution(answer, '调试')
  const log = new Retrieval(e, '通用')
  log.step(1)
  log.step(2)
  log.step(3)
  const failure = log.freeze(e, 2, 'prior')
  expect(failure.attempt).toBe(2)
  expect(failure.nodes[3]).toMatchObject({ state: '失败', error: 'STAGE_INTERRUPTED' })
  expect(failure.nodes[4].state).toBe('跳过')
})
it('P43 限额先去正文，保留去向，过小配额明确失败，脱敏不影响原快照', () => {
  const { trace } = isolated()
  const item = trace.nodes[7].output[0]
  item.excerpt = 'x'.repeat(280000)
  const copy = bounded(trace)
  expect(copy.truncated).toContain('省略')
  expect(copy.nodes[7].output[0].id).toBe(item.id)
  expect(copy.nodes[7].output[0].excerpt).toBeUndefined()
  expect(item.excerpt).toHaveLength(280000)
  expect(() => bounded(trace, 25)).toThrow('TRACE_CAPACITY')
  expect(safeText('token=abc123 sk-test123 info@example.com 13912345678')).not.toMatch(
    /abc123|test123|example|139/,
  )
})
it('P43 通用库精确匹配和邻片分别记录，重复项与超限项保留去向', () => {
  const a = { library: 'A', item: 'X', v: 1, page: 1, index: 0, quote: '原文', score: 1 } as Source
  const b = { ...a, index: 1, score: 0.25 }
  const log = new GeneralRetrieval(
    {},
    { question: '问', version: 1 } as Turn,
    { ...defaults('调试'), recall: 1 },
    ['A'],
  )
  log.plan('问', {})
  log.recall([b, a, { ...a, score: 0.25 }])
  log.rank([a, b], [a], [a], false)
  log.context([a], [a])
  expect(log.nodes[3].output.map((x) => x.score)).toEqual([0.25, 1, 0.25])
  expect(log.nodes[4].excluded.map((x) => x.reason)).toEqual([
    '同库同修订同切片，保留最高分',
    '超出召回上限',
  ])
  expect(log.nodes[5].state).toBe('跳过')
  expect(log.nodes[6].parents).toEqual(['5'])
  expect(log.nodes[7].output[0].excerpt).toBe('原文')
})

import { diagnose } from '../../src/domain/diagnosis'
import { bench, judge } from '../../src/domain/paperBench'
import { verifyRow } from '../../src/domain/paperVerification'
import { recordGrade } from '../../src/domain/scoreTrace'
import { phase, tick } from '../../src/domain/generationTrace'
it('P45 真实规则链：单独改变原始候选与筛选输入，相同回答定位到不同步骤', () => {
  const original = isolated()
  const trial = { ...bench.find((x) => x.id === 'B01')!, required: ['pub_p'] }
  const examples = [isolated('missing'), isolated('invalid')]
  expect(textOf(examples[0].answer)).toEqual(textOf(examples[1].answer))
  const results = examples.map(({ answer }) => {
    const trace = beginExecution(answer, '调试'),
      log = captureOf(trace)!
    log.expectedShelf = captureOf(original.answer)!.shelf
    const paper = verifyRow(log.shelf!, trial, judge(log.shelf!, trial, answer, 'public'))
    const question = {
      id: crypto.randomUUID(),
      question: '只核对正式版穿心莲肺炎发生率的 P 值',
      expected: '',
      evidence: '',
      trial,
    }
    recordGrade(
      log,
      question,
      { trace, text: textOf(answer), sources: [], paper, retrieved: [] },
      ['回答'],
      { 回答: paper.pass },
      '隔离规则',
      tick(),
    )
    return diagnose(log.freeze(trace)).findings.map((f) => f.first)
  })
  expect(results).toEqual([[4], [7]])
})

it('P48 脱敏嵌套字段、带引号请求头及分隔号码，保留研究数据', () => {
  const fixture =
    '{"Authorization":"Bearer TEST_HEAD_48","token":"TEST_JSON_48"} 139-0000-0000 +86 139 0000 0000'
  expect(safeText(fixture)).not.toMatch(/TEST_HEAD|TEST_JSON|139/)
  expect(safeText('95% CI 0.38–0.99，P=0.039，P=0.112，2021-03-18')).toBe(
    '95% CI 0.38–0.99，P=0.039，P=0.112，2021-03-18',
  )
})

it('P48 检索错误、生成明细和模型请求记录只保留脱敏字段', () => {
  const log = new Retrieval({}, '通用')
  const payload = '13900000000 secret=test48'
  const fields = { token: 'KEY_48', 内容: [payload], 次数: 4 }
  log.step(1, fields, [], { error: payload })
  phase(log, 10, tick(), fields, '失败', payload)
  const snapshot = log.freeze(beginExecution(isolated().answer, '调试'))
  expect(JSON.stringify(snapshot)).not.toMatch(/test48|13900000000|KEY_48/)
  expect(log.generation?.nodes[10]?.fields.次数).toBe(4)
  expect(fields.token).toBe('KEY_48')
})
