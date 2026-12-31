import { it, expect } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { routes } from '../../src/app/routes'
import { canEnter, main } from '../../src/app/navigation'
import { seed } from '../../src/domain/model'
import { prepareDirectory } from '../../src/domain/directory'
import { access, agents } from '../../src/domain/agents'
import { ensurePaperAgent } from '../../src/application/agents'
import { presetId, presetAgentId } from '../../src/domain/paperSources'
import { evaluationGate } from '../../src/domain/evaluationAccess'
import { scopeBook, destination, checkedQuery, reportFilters } from '../../src/app/evaluationRoutes'
import { targets } from '../../src/application/evaluations'
const root = '/operation/evaluations'
const path = '/agent/research-papers/chat'
async function visit(url: string) {
  const r = createRouter({ history: createMemoryHistory(), routes })
  await r.push(url)
  return r.currentRoute.value
}
it('P25 主站保留原入口，评测中心与问答明细同级，报告和问题只选中一个菜单', async () => {
  expect((await visit('/')).path).toBe('/home')
  expect(main.slice(-2).map((i) => [i.group, i.label])).toEqual([
    ['知识治理', '问答明细'],
    ['知识治理', '评测中心'],
  ])
  for (const leaf of ['', '/report/old', '/issues']) {
    const r = await visit(
      '/agent/evaluations' + leaf + '?library=A&case=B01&group=未通过&search=原题',
    )
    expect(r.path).toBe(root + leaf)
    expect(r.query).toMatchObject({ library: 'A', case: 'B01', group: '未通过', search: '原题' })
    expect(main.filter((i) => i.path === r.meta.menu).map((i) => i.path)).toEqual([root])
  }
})
it('P25 旧入口保留回答、库与返回来源。冲突、重复、失效定位不回落示范库', async () => {
  expect((await visit('/knowledge/assistant')).path).toBe('/knowledge/assistant')
  expect((await visit(path)).path).toBe(path)
  const legacy = await visit('/knowledge/papers-1/evaluation?taskId=r&case=B01&group=通过')
  expect(legacy.path).toBe(root + '/report/r')
  expect(legacy.query).toMatchObject({
    library: 'papers-1',
    case: 'B01',
    group: '通过',
    from: 'library',
  })
  const a = await visit(path + '?view=evaluation&answer=prior')
  expect(a.path).toBe(root)
  expect(a.query).toMatchObject({
    library: presetId,
    app: presetAgentId,
    answer: 'prior',
    from: 'chat',
  })
  expect(destination(a.query)).toMatchObject({ path, query: { answer: 'prior' } })
  const b = await visit('/knowledge/assistant?view=evaluation&library=private')
  expect(b.query.library).toBe('private')
  expect(b.query.app).toBeUndefined()
  expect((await visit('/knowledge/gone/evaluation/')).query.library).toBe('gone')
  expect((await visit('/agent/evaluations?taskId=t&group=未通过')).path).toBe(root + '/report/t')
  expect((await visit('/agent/evaluations?taskId=t&tab=tasks')).path).toBe(root)
  expect(
    reportFilters({
      library: 'A',
      run: '1',
      row: 'TR-01',
      ref: 'attempt',
      search: '差旅',
      group: '未通过',
      metric: '引用正确',
      part: '未命中',
      anchor: 'claim-E1',
      from: 'agent',
    }),
  ).toEqual({
    search: '差旅',
    group: '未通过',
    metric: '引用正确',
    part: '未命中',
    anchor: 'claim-E1',
    from: 'agent',
  })
  for (const url of [
    '/knowledge/x/evaluation?library=y',
    '/knowledge/assistant?view=evaluation&library=',
    '/knowledge/assistant?view=evaluation&library=a&library=b',
    path + '?view=evaluation&library=bad',
    '/agent/evaluations?taskId=a&taskId=b',
  ]) {
    const r = await visit(url)
    expect(r.path).toBe(root)
    expect(r.query.invalid).toBeTruthy()
    expect(r.query.library).toBeUndefined()
  }
  expect(() => checkedQuery({ from: 'https://outside.invalid' })).toThrow()
  expect(() => checkedQuery({ library: ['A', 'B'] })).toThrow()
})
it('P25 权限按现有对象分配，乙保留自有库，统计权限不足以读取评测', () => {
  const m = seed()
  prepareDirectory(m)
  expect(canEnter('a', root, ['analytics.查看'])).toBe(false)
  expect(canEnter('b', root, ['agent.查看', 'knowledge.查看'])).toBe(true)
  expect(canEnter('qa', root, ['analytics.查看', 'agent.查看'])).toBe(false)
  expect(evaluationGate(m, 'a').preset).toBe('manage')
  for (const r of ['outside', 'qa', 'guest', 'c'] as const)
    expect(evaluationGate(m, r).sources).toEqual([])
  expect(evaluationGate(m, 'outside').preset).toBe('none')
  expect(evaluationGate(m, 'b').sources.some((v) => v.app === 'H')).toBe(true)
  ensurePaperAgent(m, 'a')
  const app = agents(m).find((a) => a.id === presetAgentId)!
  expect(access(app, 'b')).toBe(1)
  expect(evaluationGate(m, 'b').preset).toBe('chat')
  app.deleted = true
  expect(evaluationGate(m, 'a').preset).toBe('none')
  expect(evaluationGate(m, 'a').sources.some((x) => x.library === presetId)).toBe(false)
})
it('P25 入口范围不可混用，应用、所有者与使用者三者均须可访问', () => {
  const m = seed()
  prepareDirectory(m)
  const book = { ...targets(m, 'a'), datasets: [], tasks: [], archives: [] }
  const chosen = scopeBook(book, { app: 'G', library: 'A' })
  expect(chosen.targets.every((t) => t.app === 'G' && t.library === 'A')).toBe(true)
  expect(chosen.libraries.map((l) => l.id)).toEqual(['A'])
  for (const q of [
    { app: 'missing' },
    { app: 'G', library: 'B' },
    { library: 'missing' },
    { library: 'A', panel: 'research' },
  ] as Record<string, string>[])
    expect(() => scopeBook(book, q)).toThrow()
  const lib = m.knowledge.libraries.find((l) => l.id === 'A')!
  const g = agents(m).find((a) => a.id === 'G')!
  expect(targets(m, 'editor').targets.some((v) => v.app === 'G')).toBe(true)
  lib.grants.editor = 0
  expect(targets(m, 'editor').targets.some((v) => v.app === 'G')).toBe(false)
  g.owner = 'editor'
  g.members.a = '维护者'
  expect(targets(m, 'a').targets.some((v) => v.app === 'G')).toBe(false)
})
