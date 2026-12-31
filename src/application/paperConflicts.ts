import { type Edition, groupStudies, type HistoryEntry } from '../domain/paperLinks'
import {
  actionsFor,
  reviewStage,
  pendingStatus,
  compareOutcomes,
  noticeFor,
  policy,
  statuses,
  type Difference,
  type Verdict,
} from '../domain/paperConflicts'
import { libraryLevel, itemLevel, type Library } from '../domain/knowledge'
import { authorized } from '../domain/permissions'
import { roles, type Role, type Meta } from '../domain/model'

// Stable per library, document pair and outcome. Never use the display ID to
// authorize a write. Evidence and permissions are resolved again in the transaction.
function issueNumber(library: string, ids: string[], d: Difference) {
  const key = JSON.stringify([
    library,
    [...ids].sort(),
    d.endpoint,
    d.left?.arm,
    d.left?.control,
    d.left?.timeWindow,
  ])
  let a = 2166136261,
    b = 5381
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ key.charCodeAt(i)
  }
  return 'RH-' + [a, b].map((n) => (n >>> 0).toString(36).toUpperCase().padStart(7, '0')).join('')
}

export type ConflictIntent = {
  issueId?: string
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
  const { works, relation } = groupStudies(editions, history)
  const reviews = scope?.m.paperReviews?.filter((r) => r.library === scope.l.id) || []
  function build(d: Difference, papers: Edition[], members: Edition[]) {
    const itemIds = papers.map((e) => e.id)
    const issueId = issueNumber(scope?.l.id ?? '', itemIds, d)
    const source = papers.length === 2 ? relation(papers[0], papers[1]).label : '单稿核验'
    // A direct link depends only on this pair. A third document hidden from
    // the assignee must not make the same assignment appear unreviewed.
    function stampFor(group: Edition[]) {
      const ids = group.map((e) => e.id)
      const events = history
        .filter((h) => h.ids.every((id) => ids.includes(id)))
        .map((h) => h.event || h.at)
      return JSON.stringify([
        policy,
        d.endpoint,
        d.left?.arm,
        d.left?.control,
        d.category,
        papers.map((e) => [e.id, e.n, e.extractionId, e.fields]),
        ids,
        events[0],
        events.length,
        ...(d.left?.timeWindow ? [d.left.timeWindow] : []),
      ])
    }
    const signature = stampFor(source === '同组关联' ? members : papers)
    const previous = stampFor(members)
    const legacy =
      previous !== signature && reviews.some((r) => !r.issueId && r.stamp === previous)
        ? previous
        : undefined
    const matching = reviews.filter(
      (r) => r.stamp === signature || (!r.issueId && r.stamp === legacy),
    )
    const latest = matching[0]
    const status = latest
      ? statuses[latest.action]
      : d.category === '结果一致'
        ? '无变化'
        : '待确认'
    const editable = !!scope && papers.every((e) => e.editable)
    const permitted = (r: Role) =>
      !!scope &&
      (!scope.m.directory || authorized(scope.m.directory, r, 'knowledge')) &&
      libraryLevel(scope.l, r) >= 4 &&
      itemIds.every((id) => {
        const item = scope.l.items.find((i) => i.id === id)
        return item && itemLevel(scope.l, item, r) >= 4
      })
    const assignee = latest?.assignee
    const orphan = !!assignee && ['处理中', '待验收'].includes(status) && !permitted(assignee)
    const log = editable
      ? matching.map(({ action, note, actor, at, assignee, workflow }) => ({
          workflow,
          action,
          note,
          actor,
          at,
          assignee,
        }))
      : []
    const people = manager && editable ? (Object.keys(roles) as Role[]).filter(permitted) : []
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
      issueId,
      source,
      workflow: status === '无变化' ? '—' : latest ? (latest.workflow ?? '未记录') : '待确认',
      conclusion: pendingStatus(status) ? '尚未裁定' : status === '已忽略' ? '误报' : status,
      orphan: editable && orphan,
      papers,
      status,
      effect,
      restricted,
      log,
      people,
      assignee: editable ? assignee : undefined,
      actions:
        editable && permitted(scope.who)
          ? orphan && manager
            ? (['分派'] as Verdict[])
            : actionsFor(status, manager, scope.who === assignee, d.category)
          : [],
      stamp: signature,
      legacy,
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
  if (!f || (x.issueId !== undefined && x.issueId !== f.issueId) || !f.actions.includes(x.action))
    throw Error('任务已更新或无权执行此操作，请刷新')
  if (typeof x.note !== 'string' || !x.note.trim() || x.note.length > 500)
    throw Error('请填写 1 至 500 字复核说明')
  if (x.action === '分派' && (!x.assignee || !f.people.includes(x.assignee)))
    throw Error('处理人需有全部相关稿件的编辑权限')
  const assignee =
    x.action === '分派' ? x.assignee : x.action === '重新打开' ? undefined : f.assignee
  const log = (m.paperReviews ??= [])
  log.unshift({
    library: l.id,
    issueId: f.issueId,
    revisions: f.papers.map((e) => e.n),
    endpoint: f.endpoint,
    category: f.category,
    items: f.papers.map((e) => e.id),
    stamp: f.stamp,
    workflow: reviewStage[x.action],
    action: x.action,
    note: x.note.trim(),
    actor: who,
    at,
    assignee,
  })
  return log[0]
}
