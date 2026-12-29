import { it, expect } from 'vitest'
import { openPreset, askPreset } from '../../src/application/researchPreset'
import { publicTrial, writeCase } from '../../src/application/paperTracking'
import { createTicket, diagnose, advance, stage, simulate } from '../../src/domain/paperAudit'
import { bench, totals } from '../../src/domain/paperBench'
const s = openPreset(),
  question = '穿心莲提取物能显著降低肺炎发生率吗？'
const answer = askPreset(s, { question }),
  sample = { question, answer }
it('示范库走原评分器，保留严格标注扣分，外部目标与每条原文一致', () => {
  const rows = bench.map((c) => publicTrial(s, c.id))
  expect(rows.filter((r) => !r.pass).map((r) => r.id)).toEqual(['A01'])
  expect(totals(rows)).toMatchObject({
    wrong: 0,
    passed: 69,
    n: 70,
    covered: 137,
    required: 137,
    correct: 138,
    cited: 139,
    landed: 147,
    links: 147,
  })
  for (const row of rows) {
    const d = diagnose(s, { question, answer: row.answer, row }, '原始回答')
    expect(d.valid, row.id).toBe(row.links)
    expect(d.ok, row.id).toBe(row.pass)
  }
})
it('跨版、缺少声明和页码错位各自定位，问题副本不污染原始回答', () => {
  const original = JSON.stringify(answer)
  expect(diagnose(s, sample, '跨版错引')).toMatchObject({ wrong: true, ok: false, valid: 2 })
  expect(diagnose(s, sample, '页码错误')).toMatchObject({ wrong: false, ok: false, valid: 2 })
  expect(diagnose(s, sample, '遗漏撤回声明').issues).toContain('缺少撤回依据')
  expect(diagnose(s, sample, '原始回答').ok).toBe(true)
  expect(JSON.stringify(answer)).toBe(original)
  expect(() =>
    simulate(s, askPreset(s, { question: '只看穿心莲正式版的肺炎发生率' }), '跨版错引'),
  ).toThrow()
})
it('跟踪记录拒绝跳步、重复登记和并发覆盖，复测失败不能关闭', () => {
  const d = diagnose(s, sample, '跨版错引')
  const t = createTicket(sample, '跨版错引', '版本绑定', '串版', d)
  const items = writeCase([], t)
  expect(() => advance(t, '复测', '', d)).toThrow()
  expect(() => writeCase(items, { ...t, id: 'dup' })).toThrow()
  const pending = advance(t, '处理', '重新绑定')
  const failed = advance(pending, '复测', '', d)
  expect(stage(failed)).toBe('复测未通过')
  const closed = advance(
    advance(failed, '处理', '恢复原出处'),
    '复测',
    '',
    diagnose(s, sample, '原始回答'),
  )
  expect(stage(closed)).toBe('已关闭')
  expect(stage(advance(closed, '重开', ''))).toBe('待处理')
  expect(() => writeCase(writeCase(items, pending), pending)).toThrow()
})
it('指标文本、显著性标签、来源和页面分别检查，同一终点多治疗组不串行', () => {
  for (const change of [
    { text: '肺炎 P 0.039' },
    { significant: true },
    { source: { ...answer.facts[0].source, path: answer.facts[1].source.path } },
  ]) {
    const a = structuredClone(answer)
    Object.assign(a.facts[0], change)
    const d = diagnose(s, { question, answer: a }, '原始回答')
    expect(d.valid).toBe(2)
    expect(d.wrong).toBe('source' in change)
  }
  const a = publicTrial(s, 'A01')
  const d = diagnose(s, { question, answer: a.answer, row: a }, '原始回答')
  expect(d).toMatchObject({ valid: 4, total: 4, ok: false, wrong: false })
  const ticket = createTicket(
    { question, answer: a.answer, row: a },
    '原始回答',
    '标注争议',
    '待核对',
    d,
  )
  const failed = advance(advance(ticket, '处理', '保留冻结标注'), '复测', '', d)
  expect(stage(failed)).toBe('复测未通过')
  expect(() => advance(failed, '人工确认', '跳过')).toThrow()
})
it('引用一致的主观反馈需要人工核实，不能用引用匹配率自动关单', () => {
  const d = diagnose(s, sample, '原始回答')
  const pending = advance(
    createTicket(sample, '原始回答', '其他', '表述有疑问', d),
    '处理',
    '核对措辞',
  )
  const review = advance(pending, '复测', '', d)
  expect(stage(review)).toBe('复测未通过')
  expect(stage(advance(review, '人工确认', '已核实结论边界'))).toBe('已关闭')
})
it('历史八题逐一对应已归档的复盘记录', async () => {
  const { historyNotes } = await import('../../src/domain/paperHistory')
  expect(historyNotes).toHaveLength(8)
  expect(historyNotes.every((x) => x.cause && x.fix && x.outcome === '通过')).toBe(true)
})
it('P12.1 仅复核确有预印本四药组原文的可选指标，不覆盖原得分或其他故障', async () => {
  const { supplement } = await import('../../src/domain/supplement')
  const a = publicTrial(s, 'A01')
  expect(supplement(s, a)).toMatchObject({ correct: 4, cited: 4 })
  expect(a.pass).toBe(false)
  for (const edit of ['page', 'value', 'missing', 'duplicate', 'binding', 'status']) {
    const r = structuredClone(a),
      fs = r.answer!.facts
    const v = fs.find((f) => f.metric === 'aRR')!
    if (edit === 'page') v.source.page++
    if (edit === 'value') v.value = [0.63, 0.33, 1.18]
    if (edit === 'missing') fs.shift()
    if (edit === 'duplicate') fs.push(v)
    if (edit === 'binding') v.source = fs[0].source
    if (edit === 'status') v.significant = true
    expect(supplement(s, r), edit).toBeUndefined()
  }
})
