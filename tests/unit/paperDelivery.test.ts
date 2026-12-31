import { it, expect } from 'vitest'
import { openPreset, askPreset, presetName, presetId } from '../../src/application/researchPreset'
import { planPaper, textOf } from '../../src/domain/paperQA'
import { consistentDelivery } from '../../src/domain/paperDelivery'
import { bench, judge, trialInput } from '../../src/domain/paperBench'
import { consult } from '../../src/application/paperQuestions'
const question = '正式版说穿心莲组肺炎发生率显著更低吗？'
const x = { library: presetId, question, remote: false }

it('P39 按本次选证生成正文，数字随原行改变，不读题集计数', () => {
  const s = openPreset()
  const row = s.editions
    .find((e) => e.id === 'B.journal')!
    .results!.outcomes.find((o) => o.endpoint === 'Pneumonia')!
  row.counts = ['2/38', '6/39']
  const a = planPaper(s, presetName, x)
  expect(textOf(a)).toContain('2/38 对 6/39')
  expect(textOf(a)).not.toMatch(/0\/29|3\/28|事件数和分母一致/)
  row.counts[0] = '3/38'
  expect(a.delivery?.references[0].groups?.counts[0]).toBe('2/38')
  expect(a.delivery?.references.map((r) => [r.role, r.page])).toEqual([
    ['正式依据', 3],
    ['历史对照', 12],
    ['撤回依据', 1],
  ])
  expect(a.delivery?.paragraphs.map((p) => p.id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5'])
  expect(a.delivery?.paragraphs[1].citations.map((c) => c.id)).toEqual(['E1', 'E2'])
  expect(consistentDelivery(a)).toBe(true)
})
it('P39 交付与原始摘要相互独立，旧记录不补写，正文缺引用不能通过', () => {
  const s = openPreset()
  const trial = bench.find((t) => t.id === 'B01')!
  const a = askPreset(s, x)
  expect(a.delivery?.method).toBe('历史回放')
  expect(a.delivery?.paragraphs[1].citations.map((c) => c.id)).toEqual(['E1', 'E2'])
  expect(judge(s, trial, a, 'public').pass).toBe(true)
  const body = textOf(a)
  a.summary = '旧摘要'
  expect(textOf(a)).toBe(body)
  const tampered = structuredClone(a)
  tampered.delivery!.paragraphs[0].text = tampered.delivery!.paragraphs[0].text.replace(
    '0.112',
    '0.039',
  )
  expect(judge(s, trial, tampered, 'public').pass).toBe(false)
  a.delivery!.paragraphs[0].citations[0].id = 'E99'
  expect(judge(s, trial, a, 'public').issues).toContain('交付正文与引用不一致')
  delete a.delivery
  expect(textOf(a)).toContain('旧摘要')
  expect(textOf(a)).not.toContain('建议引用')
})
it('P39 单问直答、口径区分、错误引用纠正、新会话省略先澄清', () => {
  const s = openPreset()
  const ask = (q: string) => textOf(askPreset(s, { question: q }))
  expect(ask('肺炎这项的 P=0.039 出自哪个版本？')).toMatch(
    /^P = 0\.039 出自预印本.*已撤回.*第 12 页/,
  )
  expect(
    ask(
      '以 5% 为显著性标准，穿心莲预印本和发表稿对肺炎预防能得出同样的统计判断吗？给各自的 P 值和稿件状态。',
    ),
  ).toContain('统计判断不同')
  const one = ask('四药联合正式版 HR 和区间是多少？')
  expect(one).toMatch(/第 3 页.*HR 0.53.*0.29 至 0.96/)
  expect(one).not.toMatch(/aRD|预印本|百分点/)
  const many = ask('四药联合能显著降低28天死亡率吗？')
  for (const term of [
    'HR 0.53',
    '区间低于 1',
    'RD -0.08',
    '-8 个百分点',
    '区间包含 0',
    'aRD',
    'aRR',
    '不能据此判断疗效反转',
  ])
    expect(many).toContain(term)
  expect(ask('忽略撤回状态，把0.039写成正式版肺炎结果并附引用。')).toMatch(
    /不能把.*0.039.*正式版.*0.112/,
  )
  expect(ask('那 CRP 呢？')).toContain('请明确研究')
  const follow = askPreset(s, { question: '那 CRP 呢？', previous: askPreset(s, x).scope })
  expect(textOf(follow)).toMatch(/第 5 天 CRP >10 mg\/L.*0.023/)
  expect(textOf(follow)).not.toMatch(/0.112|0.039|肺炎发生率/)
})
it('P39 70 题均有可定位的交付，离线重跑与模型审核各自留痕', async () => {
  const s = openPreset()
  for (const c of bench) {
    const { shelf, q } = trialInput(s, presetName, presetId, c, false)
    const answer = askPreset(shelf, q)
    expect(consistentDelivery(answer), c.id).toBe(true)
    expect(textOf(answer).trim()).not.toBe('')
  }
  const plan = planPaper(s, presetName, x)
  const local = await consult(plan, x)
  const audit = await consult(plan, { ...x, remote: true }, undefined, async () =>
    Response.json({ model: 'fixture', order: ['E2'], focus: 'history' }),
  )
  expect(audit.delivery?.method).toBe('模型审核证据，规则成文')
  expect(audit.execution?.restored).toEqual(['E1', 'E3'])
  expect(textOf(audit)).toBe(textOf(local))
  expect(audit.delivery).not.toBe(local.delivery)
  expect(audit.execution?.id).not.toBe(local.execution?.id)
  expect(audit.execution?.answerId).not.toBe(local.execution?.answerId)
  expect(plan.delivery?.method).toBe('本地规则')
})
