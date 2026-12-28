import { type Edition, groupStudies, type HistoryEntry } from '../domain/paperLinks'
import {
  actionsFor,
  compareOutcomes,
  noticeFor,
  policy,
  statuses,
  type Difference,
  type Verdict,
} from '../domain/paperConflicts'
import { libraryLevel, itemLevel, type Library } from '../domain/knowledge'
import { roles, type Role, type Meta } from '../domain/model'

export type ConflictIntent = {
  op: 'paperReview'
  item: string
  stamp: string
  action: Verdict
  note: string
  assignee?: Role
}
export function findingsFor(
  m: Meta,
  l: Library,
  who: Role,
  editions: Edition[],
  history: HistoryEntry[],
) {
  return deriveFindings(editions, history, { m, l, who })
}

export function deriveFindings(
  editions: Edition[],
  history: HistoryEntry[],
  scope?: { m: Meta; l: Library; who: Role },
) {
  const manager = !!scope && libraryLevel(scope.l, scope.who) >= 5
  const { works } = groupStudies(editions, history)
  const reviews = scope?.m.paperReviews?.filter((r) => r.library === scope.l.id) || []
  function build(d: Difference, papers: Edition[], members: Edition[]) {
    const itemIds = papers.map((e) => e.id)
    const memberIds = new Set(members.map((e) => e.id))
    const events = history
      .filter((h) => h.ids.every((id) => memberIds.has(id)))
      .map((h) => h.event || h.at)
    const signature = JSON.stringify([
      policy,
      d.endpoint,
      d.left?.arm,
      d.left?.control,
      d.category,
      papers.map((e) => [e.id, e.n, e.extractionId, e.fields]),
      members.map((e) => e.id),
      events[0],
      events.length,
    ])
    const matching = reviews.filter((r) => r.stamp === signature)
    const latest = matching[0]
    const status = latest
      ? statuses[latest.action]
      : d.category === '结果一致'
        ? '无变化'
        : '待确认'
    const editable = !!scope && papers.every((e) => e.editable)
    const assignee = latest?.assignee
    const log = editable
      ? matching.map(({ action, note, actor, at, assignee }) => ({
          action,
          note,
          actor,
          at,
          assignee,
        }))
      : []
    const people =
      manager && editable
        ? (Object.keys(roles) as Role[]).filter(
            (r) =>
              libraryLevel(scope.l, r) >= 4 &&
              itemIds.every(
                (id) =>
                  itemLevel(
                    scope.l,
                    scope.l.items.find((i) => i.id === id)!,
                    r,
                  ) >= 4,
              ),
          )
        : []
    const restricted = papers.some((e) => e.results?.withdrawal || e.fields.kind === '撤回声明')
    const effect = restricted
      ? '涉及撤回材料，仅供历史核验'
      : status === '已确认'
        ? '已确认，引用时须说明差异'
        : status === '已忽略'
          ? '已排除本条告警'
          : status === '无变化'
            ? '本行未发现差异'
            : '尚未确认，不作为已核实结论'
    return {
      ...d,
      papers,
      status,
      effect,
      restricted,
      log,
      people,
      assignee: editable ? assignee : undefined,
      actions: editable ? actionsFor(status, manager, scope.who === assignee, d.category) : [],
      stamp: signature,
    }
  }
  const rows = []
  for (const w of works) {
    const manuscripts = w.editions.filter((e) => !['更正声明', '撤回声明'].includes(e.fields.kind))
    // A notice and its watermarked copy are evidence for one event. Never
    // propagate a withdrawal through DOI equality alone or to later revisions.
    const covered = new Set<string>()
    for (const e of w.editions.filter((e) => e.fields.kind === '撤回声明')) {
      const affected = manuscripts.filter(
        (x) =>
          x.results?.withdrawal &&
          x.date &&
          e.date &&
          x.date < e.date &&
          x.fields.doi &&
          x.fields.doi.toLowerCase() === e.fields.doi.toLowerCase(),
      )
      const papers = affected.length === 1 ? [affected[0], e] : [e]
      if (papers.length === 2) covered.add(papers[0].id)
      rows.push(build(noticeFor(e)!, papers, papers))
    }
    for (const e of w.editions) {
      if (covered.has(e.id) || e.fields.kind === '撤回声明') continue
      const notice = noticeFor(e)
      if (notice) rows.push(build(notice, [e], [e]))
    }
    for (const [i, a] of manuscripts.entries()) {
      for (const b of manuscripts.slice(i + 1)) {
        for (const d of compareOutcomes(a, b)) rows.push(build(d, [a, b], w.editions))
      }
    }
  }
  return rows
}
export type Finding = ReturnType<typeof findingsFor>[number]

export function reviewFinding(
  m: Meta,
  l: Library,
  who: Role,
  x: ConflictIntent,
  rows: Finding[],
  at: string,
) {
  const f = rows.find((r) => r.stamp === x.stamp && r.papers[0].id === x.item)
  if (!f || !f.actions.includes(x.action)) throw Error('任务已更新或无权执行此操作，请刷新')
  if (typeof x.note !== 'string' || !x.note.trim() || x.note.length > 500)
    throw Error('请填写 1 至 500 字复核说明')
  if (x.action === '分派' && (!x.assignee || !f.people.includes(x.assignee)))
    throw Error('处理人需有全部相关稿件的编辑权限')
  const assignee =
    x.action === '分派' ? x.assignee : x.action === '重新打开' ? undefined : f.assignee
  const log = (m.paperReviews ??= [])
  log.unshift({
    library: l.id,
    items: f.papers.map((e) => e.id),
    stamp: f.stamp,
    action: x.action,
    note: x.note.trim(),
    actor: who,
    at,
    assignee,
  })
}
