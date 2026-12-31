import { expect, it } from 'vitest'
import { canEnter, main } from '../../src/app/navigation'
import {
  center,
  homeTasks,
  recentEvaluations,
  scopeBook,
  invalidLocation,
  destination,
} from '../../src/app/evaluationRoutes'
import type { Book } from '../../src/application/evaluations'

it('P34 主导航保留原分组，角色、菜单权限和可评测对象需同时满足', () => {
  expect(main.filter((i) => i.path === center)).toHaveLength(1)
  expect(main.slice(-2).map((i) => [i.group, i.label])).toEqual([
    ['知识治理', '问答明细'],
    ['知识治理', '评测中心'],
  ])
  for (const role of ['a', 'b', 'editor', 'qa', 'guest', 'outside', 'c'] as const) {
    const eligible = ['a', 'b', 'editor'].includes(role)
    expect(canEnter(role, center, ['agent.查看'], true)).toBe(eligible)
    expect(canEnter(role, center, ['knowledge.查看'], true)).toBe(eligible)
    expect(canEnter(role, center, ['analytics.查看'], true)).toBe(false)
    expect(canEnter(role, center, ['agent.查看', 'knowledge.查看'], false)).toBe(false)
  }
})
const target: Book['targets'][number] = {
  app: '',
  version: 1,
  library: 'A',
  label: '制度库',
  revision: 1,
  scope: '[]',
  model: 'local',
  kind: '制度',
}
const task = (started: number): Book['tasks'][number] => ({
  id: 'task' + started,
  name: '任务' + started,
  started,
  state: '已完成',
  done: 4,
  total: 4,
  target,
  mode: '重新执行',
  dataset: 'test@1',
  version: 1,
  revision: 2,
  remote: false,
  caseIds: ['private'],
})
it('P34 首页按开始时间合并已有任务和历史归档，只展示三个摘要，不改变工作区顺序', () => {
  const tasks = [task(1), task(4), task(2)]
  const archives = [{ id: 'archive', name: '之前', target, started: 3 }]
  const summary = recentEvaluations({ tasks, archives })
  expect(summary.map((x) => x.id)).toEqual(['task4', 'archive', 'task2'])
  expect(summary[0]).toEqual({
    id: 'task4',
    name: '任务4',
    started: 4,
    status: '已完成 · 已执行 4/4',
    to: { path: center, query: { from: 'home', tab: 'tasks', taskId: 'task4' } },
  })
  expect(summary[1].status).toBe('已归档')
  expect(tasks.map((t) => t.started)).toEqual([1, 4, 2])
  expect(recentEvaluations({ tasks: [], archives: [] })).toEqual([])
})
it('P34 快捷入口定位原工作区，失效或超出权限的历史对象不回落到其他任务', () => {
  const book = {
    tasks: [task(1)],
    archives: [],
    targets: [target],
    libraries: [],
    datasets: [],
  } as Book
  expect(homeTasks).toEqual({ path: center, query: { from: 'home', tab: 'tasks' } })
  expect(destination(homeTasks.query)).toBe('/home')
  const query = recentEvaluations(book)[0].to.query
  expect(scopeBook(book, query).tasks).toHaveLength(1)
  expect(() => scopeBook({ ...book, tasks: [] }, query)).toThrow(invalidLocation)
  expect(() => scopeBook(book, { ...query, library: 'B' })).toThrow(invalidLocation)
  expect(() => scopeBook({ ...book, targets: [] }, homeTasks.query)).toThrow(invalidLocation)
})
