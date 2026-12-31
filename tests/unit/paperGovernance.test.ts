import { it, expect } from 'vitest'
import { classify, compareOutcomes } from '../../src/domain/paperConflicts'
import type { Outcome } from '../../src/domain/paperClaims'
import type { Edition } from '../../src/domain/paperLinks'
const row: Outcome = {
  arm: 'A',
  control: 'B',
  endpoint: 'pneumonia',
  timeWindow: '14 days',
  counts: ['0/29', '3/28'],
  estimates: [
    {
      metric: 'P',
      value: 0.039,
      quote: '',
      anchor: { page: 1, start: 0, end: 0, excerpt: '', section: '', locator: '', statistic: 'P' },
    },
  ],
}
it('P27 组别、时间窗、终点、单位或调整依据不同时禁止直接判显著性或反转', () => {
  const other: Outcome = { ...row, estimates: [{ ...row.estimates[0], value: 0.112 }] }
  expect(classify(row, other)).toBe('显著性变化')
  for (const edit of [
    { arm: 'C' },
    { control: 'A' },
    { timeWindow: '7 days' },
    { endpoint: 'CRP' },
    { counts: ['0/31', '3/28'] as [string, string] },
  ]) {
    expect(classify(row, { ...other, ...edit })).toBe('证据不足')
  }
  const rd: Outcome = {
    ...row,
    estimates: [
      {
        ...row.estimates[0],
        metric: 'RD',
        value: -0.05,
        ci: [-0.1, -0.01],
        adjustment: 'age',
        unit: 'fraction',
      },
    ],
  }
  for (const edit of [{ unit: '%' }, { adjustment: 'risk' }, { adjustment: undefined }]) {
    expect(
      classify(rd, {
        ...rd,
        estimates: [{ ...rd.estimates[0], ...edit, value: 0.05, ci: [0.01, 0.1] }],
      }),
    ).toBe('统计口径变化')
  }
})
it('P27 注册号、人群冲突或重复匹配不形成确定性的跨版结论', () => {
  const study = (registration: string, population: string, outcomes: Outcome[]) =>
    ({ registration, results: { population, outcomes } }) as Edition
  const original = study('NCT1', '57', [row])
  for (const revision of [
    study('NCT2', '57', [row]),
    study('NCT1', '58', [row]),
    study('NCT1', '57', [row, row]),
  ]) {
    expect(compareOutcomes(original, revision).map((x) => x.category)).toEqual(['证据不足'])
  }
})
