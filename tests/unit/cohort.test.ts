import { expect, it } from 'vitest'
import { summarize } from '../../src/domain/cohort'
import { reconcile, type Activity } from '../../src/domain/receipts'
import type { Entry } from '../../src/domain/consumption'
it('P51 未采集与权限收回不当作零召回或已定位', () => {
  for (const state of ['未采集', '无权查看'] as const) {
    const r = summarize({ id: 'x', status: '未通过', read: { state } })
    expect(r.metrics.原始召回[0].bucket).toBe('未知')
    expect(r.metrics.记录缺口[0].bucket).toBe(state === '未采集' ? '分子' : '未知')
    expect(r.groups.责任模块[0].group).toBe('暂不定责')
  }
})
it('P51 对账按请求去重、隔离回放和缺失，保留重试与未知费用', () => {
  const day = '2026-12-31'
  const a: Activity = {
    day,
    id: 'e',
    kind: '实时执行',
    request: {
      id: 'r',
      ms: 31,
      upstream: '已响应',
      tokens: 10,
      model: 'fixture',
      purpose: '受约束生成',
    },
  }
  const c: Entry = {
    id: 'r',
    executionId: 'e',
    name: 'fixture',
    code: 'fixture',
    message: 'a',
    app: null,
    at: day,
    type: 'LLM',
    ms: 31,
    tokens: 10,
    status: '成功',
    behavior: '生成',
    purpose: '受约束生成',
  }
  const retry = { ...c, id: 'r2', executionId: 'e2', status: '失败', tokens: undefined }
  const check = reconcile(
    [c, c, retry],
    [
      a,
      { ...a, id: 'e2', request: { ...a.request!, id: 'r2', tokens: undefined } },
      { day, id: 'old', kind: '历史回放' },
      { ...a, id: 'bad', request: { ...a.request!, upstream: '未知' } },
      { ...a, id: 'stale', day: '2026-12-01' },
    ],
    [],
    day,
    day,
  )
  expect(check.matched).toHaveLength(2)
  expect(check).toMatchObject({ excluded: 1, unknown: 1 })
  expect(check.groups[0].stats).toMatchObject({
    calls: 2,
    failed: 1,
    known: 1,
    tokens: 10,
    amount: '—',
  })
  expect(reconcile([c], [a], [{ id: 'r', day, conflict: true }], day, day).matched).toHaveLength(0)
  expect(reconcile([{ ...c, tokens: 11 }], [a], [], day, day).issues[0]).toContain('不符')
  expect(reconcile([], [a], [], day, day).issues[0]).toContain('缺少匹配回执')
})
