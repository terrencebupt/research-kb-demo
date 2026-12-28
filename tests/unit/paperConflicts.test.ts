import { describe, it, expect } from 'vitest'
import { classify, compareOutcomes } from '../../src/domain/paperConflicts'
import { significant, type Estimate, type Outcome } from '../../src/domain/paperClaims'
import type { Edition } from '../../src/domain/paperLinks'
const e = (metric: Estimate['metric'], value: number, ci?: [number, number]): Estimate => ({
  metric,
  value,
  ci,
  quote: '',
  anchor: { page: 1, start: 0, end: 0, section: '', locator: '', statistic: '', excerpt: '' },
})
const sample = (estimate: Estimate): Outcome => ({
  endpoint: '30-day mortality',
  arm: 'Test',
  control: 'Control',
  counts: ['0/25', '3/25'],
  estimates: [estimate],
})
const base = sample(e('HR', 0.7, [0.6, 0.9]))
describe('不同统计量的显著性与可比范围', () => {
  it('边界值与缺失值不误判，保留零', () => {
    expect(significant(e('P', 0))).toBe(true)
    expect(significant(e('P', 0.05))).toBe(false)
    expect(significant(e('P', 1.01))).toBeUndefined()
    expect(significant(e('HR', 0.7, [0.6, 1]))).toBe(false)
    expect(significant(e('RD', 0.02, [0, 0.03]))).toBe(false)
    expect(significant(e('aRR', 0.6))).toBeUndefined()
    expect(significant(e('RR', 0.5, [1, 0.3]))).toBeUndefined()
  })
  it('分开方向、显著性、数值修订、统计口径与一致', () => {
    expect(classify(base, sample(e('HR', 1.4, [1.1, 1.9])))).toBe('方向反转')
    expect(classify(base, sample(e('HR', 0.7, [0.5, 1.2])))).toBe('显著性变化')
    expect(classify(base, sample(e('HR', 0.72, [0.6, 0.9])))).toBe('数值修订')
    expect(classify(base, sample(e('aRD', 0.2, [0.1, 0.3])))).toBe('统计口径变化')
    expect(classify(base, base)).toBe('结果一致')
  })
  it('不混合不同随访期、治疗组、样本量和不完整区间', () => {
    expect(classify(base, { ...base, endpoint: '7-day mortality' })).toBe('证据不足')
    expect(classify(base, { ...base, arm: 'Drug 2' })).toBe('证据不足')
    expect(classify(base, { ...base, counts: ['0/12', '3/25'] })).toBe('证据不足')
    expect(classify(base, sample(e('HR', 0.5)))).toBe('证据不足')
    const a = { results: { outcomes: [base] } } as Edition
    expect(compareOutcomes(a, { ...a, results: { outcomes: [base, base] } })[0].category).toBe(
      '证据不足',
    )
    expect(
      compareOutcomes({ ...a, registration: 'abc' }, { ...a, registration: 'xyz' })[0].category,
    ).toBe('证据不足')
  })
})
