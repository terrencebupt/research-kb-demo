import { expect, it } from 'vitest'
import {
  calls,
  details,
  normalize,
  totals,
  executionCall,
  detailSheet,
} from '../../src/domain/consumption'
import type { Execution } from '../../src/domain/paperExecution'
import { seed } from '../../src/domain/model'
import { example, table } from '../../src/domain/analysis'
import { operationView } from '../../src/application/operations'
import { matching, counts } from '../../src/domain/operations'
it('P41 调用按响应凭据去重，重试分列，零费用与未知分开，未确认状态不推算用量', () => {
  const m = seed()
  const e: Execution = {
    id: 'E1',
    started: Date.now(),
    origin: '评测',
    revision: 1,
    elapsed: 760,
    state: '完成',
    nodes: [],
  }
  expect(executionCall(e, null)).toBeUndefined()
  e.request = { id: 'C1', upstream: '未知', ms: 180 }
  expect(executionCall(e, null)).toBeUndefined()
  e.request.upstream = '已响应'
  e.request.tokens = 31
  const first = executionCall({ ...e, error: 'EVIDENCE' }, null)!
  const retry = executionCall(
    { ...e, id: 'E2', request: { ...e.request, id: 'C2', tokens: 42 } },
    null,
  )!
  m.paperDebugCalls = [{ ...first, cents: 0 }, retry, retry]
  const data = calls(m, 'a', '本地记录')
  const rows = normalize(data.rows, '', '9999')
  expect(totals(rows)).toMatchObject({
    calls: 2,
    tokens: 73,
    failed: 1,
    moneyCount: 1,
    amount: '0.00',
    ms: 180,
  })
  expect(
    details(rows, {
      name: '',
      message: '',
      behavior: '',
      status: '',
      origin: '评测',
      execution: 'E2',
    }).map((x) => x.id),
  ).toEqual(['C2'])
  expect(detailSheet(rows, false)[0]).not.toContain('金额（元）')
})
it('P41 同一请求内切片按文档、修订和切片编号去重', () => {
  const data = example(false),
    r = data.requests[0],
    h = r.hits[0]
  r.hits = [h, h, { ...h, v: 2 }, { ...h, item: 'Y' }]
  expect(table({ ...data, requests: [r] }, 'chunks', {}).rows.map((x) => x[0])).toEqual([
    '1',
    '1',
    '1',
  ])
})
it('P41 独立样例和无反馈业务范围互不写入', () => {
  const m = seed()
  expect(counts(matching(operationView(m, 'a', '统计样例').rows, 'P09', {})).f).toBeGreaterThan(0)
  expect(counts(matching(operationView(m, 'a').rows, 'P09', {}))).toMatchObject({ q: 0, f: 0 })
})
