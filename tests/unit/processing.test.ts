import { example, table } from '../../src/domain/analysis'
import { describe, it, expect } from 'vitest'
import {
  receiptVersions,
  receiptStatus,
  receiptScope,
  linkedJob,
} from '../../src/domain/processing'
import type { LibraryView } from '../../src/domain/knowledge'
import type { Version } from '../../src/domain/documents'
import { type Job, seedStudio, week } from '../../src/domain/pipeline'

const lib = () =>
  ({
    level: 5,
    state: '使用中',
    type: '通用知识库',
    items: [
      {
        id: 'x',
        access: 4,
        state: '使用中',
        kind: 'file',
        parent: '0',
        versions: [
          { n: 1, batch: 'u', source: 1, attempts: [{}, {}] },
          { n: 2, batch: 'r', source: 2, attempts: [{}] },
          { n: 3, source: 3 },
        ],
      },
    ],
  }) as unknown as LibraryView
describe('P37 文档回执', () => {
  it('上传日志按完整批次联查，多文件同批保留，同前缀不同批次隔离', () => {
    const d = example(false)
    d.uploads.forEach((v, i) => (v.batch = i < 2 ? 'u-123' : 'u-1234'))
    expect(table(d, 'uploads', { batch: 'u-123' }).rows).toHaveLength(2)
    expect(table(d, 'uploads', { batch: 'u-12' }).rows).toHaveLength(0)
    expect(table(d, 'uploads', {}).rows).toHaveLength(3)
  })
  it('上传和重传按文件修订独立计数，重试不增加回执或流程统计', () => {
    const now = Date.parse('2026-12-15T12:00:00+08:00'),
      s = seedStudio(now),
      l = lib()
    expect(s.flows).toHaveLength(3)
    expect(receiptVersions(l).map((r) => r.v.n)).toEqual([1, 2])
    expect(receiptVersions(l, 'x', 1, 'u')).toHaveLength(1)
    expect(receiptVersions(l, 'x', 1, 'r')).toHaveLength(0)
    expect(week(s.jobs, now)).toMatchObject({ ok: 1, fail: 1, rate: '50.0%', rows: { length: 5 } })
  })
  it('撤权、停用、目录失效均不显示', () => {
    const l = lib()
    expect(receiptVersions({ ...l, level: 3 })).toEqual([])
    expect(receiptVersions({ ...l, sample: true })).toEqual([])
    l.items[0].access = 3
    expect(receiptVersions(l)).toEqual([])
    l.items[0].access = 4
    l.items[0].parent = 'missing'
    expect(receiptVersions(l)).toEqual([])
  })
  it('直达链接要求完整且唯一的修订或批次', () => {
    const q = { library: 'l', item: 'x', v: '2', batch: 'b' }
    expect(receiptScope(q)).toEqual({ item: 'x', revision: 2, batch: 'b' })
    for (const bad of [
      { v: undefined },
      { item: undefined },
      { v: '0' },
      { v: '01' },
      { v: ['2'] },
      { batch: '' },
      { library: undefined },
      { v: '9007199254740992' },
    ])
      expect(receiptScope({ ...q, ...bad })).toBeUndefined()
  })
  it('实际运行编号还须匹配知识库、文件和修订，兼容写入回执', () => {
    const v = { n: 2, flowJob: 'j' } as Version
    const source = { library: 'l', item: 'x', version: 2 }
    const jobs = [{ id: 'j', exec: { source } }] as Job[]
    expect(linkedJob(jobs, 'l', 'x', v)).toBe(jobs[0])
    expect(linkedJob(jobs, 'l', 'x', { ...v, flowJob: undefined })).toBeUndefined()
    expect(linkedJob(jobs, 'l', 'x', { ...v, n: 1 })).toBeUndefined()
    expect(linkedJob(jobs, 'l', 'y', v)).toBeUndefined()
    expect(linkedJob(jobs, 'k', 'x', v)).toBeUndefined()
    expect(linkedJob([{ id: 'j', receipts: [source] }] as Job[], 'l', 'x', v)?.id).toBe('j')
  })
  it('失败时保留失败状态，恢复不代表发布', () => {
    const v = { stage: '处理完成', publishedAt: '2026-12-15' } as Version
    expect(receiptStatus(v, false, false)).toBe('已发布')
    expect(receiptStatus(v, false, true)).toBe('待重新发布')
    expect(receiptStatus(v, true, false)).toBe('原件异常')
    expect(receiptStatus({ ...v, stage: '处理失败' }, false, false)).toBe('处理失败')
  })
})
