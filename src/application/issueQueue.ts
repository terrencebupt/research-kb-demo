import { activeIssue, type Issue } from '../domain/governance'
import type { Personal } from '../domain/personal'
import type { PaperSummary } from './governance'

// A review message must follow the same live access scope as the original issue.
export function visibleReviewMail(mail: Personal['mail'], papers: PaperSummary[]) {
  const visible = new Set(papers.map((p) => p.library + '/' + p.issueId))
  return mail.filter(({ review }) => !review || visible.has(review.library + '/' + review.issueId))
}

export type IssueFilters = {
  state: string
  priority: string
  detection: string
  type: string
  term: string
  conclusion: string
  category: string
}
export function issueRows(
  issues: Issue[],
  papers: PaperSummary[],
  title: (item: string) => string,
) {
  const ordinary = issues.map((i) => ({
    id: i.id,
    object: title(i.item),
    state: i.state as string,
    type: i.type,
    detection: i.detection,
    priority: i.priority,
    confidence: i.confidence + '%',
    assignee: i.assignee,
    deadline: i.deadline,
    pending: activeIssue(i),
    paper: undefined as PaperSummary | undefined,
  }))
  const research = papers.map((p) => ({
    id: p.issueId,
    object: p.title,
    state: p.workflow,
    type: '论文复核',
    detection: '稿件对照',
    priority: '',
    confidence: '',
    assignee: p.assignee,
    deadline: undefined,
    pending: p.pending,
    paper: p,
  }))
  return [...ordinary, ...research]
}
export function filterIssues(rows: ReturnType<typeof issueRows>, q: IssueFilters) {
  const term = q.term.trim().toLowerCase()
  return rows.filter((i) => {
    const p = i.paper
    if (
      (q.type && q.type !== i.type) ||
      (q.priority && q.priority !== i.priority) ||
      (q.detection && q.detection !== i.detection)
    )
      return false
    if (q.state === 'pending' ? !i.pending : q.state && q.state !== i.state) return false
    if (p?.status === '无变化' && !q.conclusion) return false
    if (q.conclusion && (!p || (q.conclusion !== 'all' && p.conclusion !== q.conclusion)))
      return false
    if (q.category && p?.category !== q.category) return false
    return [i.id, i.type, i.object, p?.study, p?.pair, p?.category, p?.search, p?.endpoint]
      .join(' ')
      .toLowerCase()
      .includes(term)
  })
}
