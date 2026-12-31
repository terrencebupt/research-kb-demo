import { docs, type Meta, type Role } from '../domain/model'
import { libraryLevel, available, makeLibrary, draft, newItem, kbView } from '../domain/knowledge'
import {
  initialBoard,
  normalize,
  boardIssue,
  exampleTasks,
  sampleVisits,
  type BoardRow,
  type Workspace,
  type Task,
} from '../domain/workbench'

import type { PaperSummary } from './governance'

// An open issue belongs to either the management queue or the assigned
// editor. Keep one task ID across returns, resubmissions and acceptance.
export function paperTasks(m: Meta, role: Role, rows: PaperSummary[]): Task[] {
  return rows.flatMap((r) => {
    if (r.status === '无变化') return []
    const l = m.knowledge.libraries.find((l) => l.id === r.library)!
    const manager = libraryLevel(l, role) >= 5
    const management = r.orphan || r.status !== '处理中'
    const assignee = management ? (manager ? role : l.owner) : r.assignee!
    if (!manager && r.assignee !== role && r.actor !== role && !r.done.includes(role)) return []
    const stage = r.orphan ? '待改派' : r.status === '待确认' ? '待分派' : r.status
    return [
      {
        id: r.issueId,
        issuePath: r.path,
        initiator: r.actor ?? '系统检测',
        assignee,
        done: r.done,
        paperState: stage,
        status: r.pending ? ('待处理' as const) : ('已完成' as const),
        at: r.updated.replace('T', ' '),
        title: stage + ' · ' + r.title + ' · ' + r.pair,
        detail: r.libraryName + ' · ' + r.study + ' · ' + r.category,
      },
    ]
  })
}

export function prepareWorkspace(m: Meta): Workspace {
  const k = m.knowledge
  if (!m.workspace) {
    // 沿用首页样例的库和文章标识。扩展的访问样本不参与首页检索。
    const samples = [
      ...docs,
      ...['打印说明', '访客登记'].map((title, j) => ({
        id: 'D0' + (5 + j),
        title,
        text: title,
        scope: '办公支持',
        libraryId: 'office',
      })),
    ]
    for (const id of ['finance', 'office']) {
      if (k.libraries.some((l) => l.id === id)) continue
      const rows = samples.filter((d) => d.libraryId === id)
      const lib = makeLibrary(id, 'a', { ...draft(), name: rows[0].scope }, '2026-11-30 09:00')
      lib.sample = true
      lib.grants = { b: 2 }
      lib.items = rows.map((d) => ({
        ...newItem(
          d.id,
          d.title,
          '0',
          '2026-12-10',
          ['D01', 'D03'].includes(d.id) ? '甲' : '乙',
          'file',
        ),
        body: d.text,
        sample: d.id,
      }))
      k.libraries.push(lib)
    }
    k.following.a = [...new Set([...(k.following.a ?? []), 'finance'])]
    k.followTimes = { ...k.followTimes, a: { ...k.followTimes?.a, finance: '2026-12-12 10:00:00' } }
    m.workspace = { boards: {}, visits: { a: sampleVisits.map((v) => ({ ...v })) }, tasks: [] }
  }
  const finance = k.libraries.find((l) => l.id === 'finance')
  if (finance) finance.financeRevoked = !m.finance
  return m.workspace
}
export type BoardAction =
  | { op: 'publish'; revision: number; rows: BoardRow[]; adopt: string[] }
  | { op: 'tasks'; enabled: boolean }
export function saveBoard(w: Workspace, role: Role, x: BoardAction) {
  if (x.op === 'tasks') {
    if (role !== 'a') throw Error('仅甲可载入待办样例')
    w.tasks = x.enabled ? exampleTasks() : []
    return x.enabled ? '已载入四条待办样例' : '已关闭待办样例'
  }
  const current = w.boards[role] ?? initialBoard(role)
  if (current.revision !== x.revision) throw Error('工作台版本冲突，已保留草稿，请重新载入核对')
  const issue = boardIssue(x.rows)
  if (issue) throw Error(issue.message)
  const rows = normalize(x.rows, current.rows, x.adopt)
  if (JSON.stringify(current.rows) === JSON.stringify(rows)) return '工作台未更改'
  w.boards[role] = { revision: current.revision + 1, rows }
  return '工作台已发布'
}
export function saveVisit(m: Meta, role: Role, library: string, id: string) {
  const l = kbView(m.knowledge, role).libraries.find((l) => l.id === library)
  const item = l?.items.find((i) => i.id === id)
  if (!l || !item || item.kind === 'folder' || !available(l, item)) return false
  const key = library + '/' + id,
    visits = m.workspace!.visits
  visits[role] = [{ key, at: Date.now() }, ...(visits[role] ?? []).filter((v) => v.key !== key)]
  return true
}
