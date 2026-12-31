import { capture } from '../domain/supplement'
import type { Meta } from '../domain/model'
import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { validate, type Context } from './service'
import { paperShelf } from './paperLinks'
import { libraryLevel } from '../domain/knowledge'
import { bench, trialInput, judge, policy } from '../domain/paperBench'
import { identify, stage, type Ticket } from '../domain/paperAudit'
import type { Shelf } from '../domain/paperQA'
import { beginExecution, finishExecution } from '../domain/paperExecution'
import { agentView } from './agentAnswers'
import { askPreset, presetName, presetId } from './researchPreset'

export function publicTrial(s: Shelf, id: string) {
  const c = bench.find((c) => c.id === id)
  if (!c) throw Error('未找到对应题目')
  const { q, shelf } = trialInput(s, presetName, presetId, c, false)
  const answer = askPreset(shelf, q)
  finishExecution(beginExecution(answer, '评测'), answer, q)
  return capture(shelf, q, judge(shelf, c, answer, 'public'))
}
export type CaseBook = { library: string; items: string[]; key: string; tickets: Ticket[] }
export function writeCase(items: Ticket[], record: Ticket) {
  if (
    stage(record) !== '已关闭' &&
    items.some(
      (x) => x.id !== record.id && identify(x) === identify(record) && stage(x) !== '已关闭',
    )
  )
    throw Error('该问题已在跟踪，请打开已有记录')
  const old = items.find((x) => x.id === record.id)
  if (old) {
    if (
      record.events.length !== old.events.length + 1 ||
      JSON.stringify(old) !== JSON.stringify({ ...record, events: record.events.slice(0, -1) })
    )
      throw Error('记录已更新，请刷新后重试')
  } else if (record.events.length !== 1 || stage(record) !== '待处理')
    throw Error('该问题已在跟踪，请打开已有记录')
  return [record, ...items.filter((x) => x.id !== record.id)]
}
export function caseKey(ctx: Context, s: Shelf, library = presetId, access = 0) {
  return JSON.stringify([
    'research-cases-v1',
    policy,
    ctx.epoch,
    ctx.role,
    ctx.session,
    library,
    access,
    s.revision,
    s.editions.map((e) => [e.id, e.n, e.fingerprint, e.extractionId]),
  ])
}
// Tickets refer to the original answer. Only public, transient benchmark rows
// need a frozen copy because they have no persistent batch.
// Library content stays in IndexedDB. Public-sample records live only in this tab.
export async function caseRecords(
  ctx: Context,
  s: Shelf,
  library?: string,
  access = 0,
  record?: Ticket,
) {
  const key = caseKey(ctx, s, library, access)
  if (!library) {
    const data = JSON.parse(sessionStorage.getItem(key) || '[]')
    if (
      !Array.isArray(data) ||
      data.some(
        (t) =>
          !t?.id ||
          !t.input?.question ||
          !t.before?.checks ||
          !Array.isArray(t.events) ||
          !t.events.length,
      )
    )
      throw Error('本标签页的跟踪记录不可用')
    if (!record) return data as Ticket[]
    const updated = writeCase(data, record)
    sessionStorage.setItem(key, JSON.stringify(updated))
    return updated
  }
  const accessBook = async (m: Meta, t: ReadTable | WriteTable) => {
    validate(m, ctx)
    const lib = m.knowledge.libraries.find((l) => l.id === library)
    if (!lib?.research || libraryLevel(lib, ctx.role) < 5) throw Error('无科研评测权限')
    const now = await paperShelf(m, t, ctx.role, library)
    if (caseKey(ctx, now, library, m.knowledge.accessRevision) !== key)
      throw Error('评测范围已更新，请重新打开')
    let book = m.paperCases?.find((b) => b.key === key)
    if (!record) return book?.tickets || []
    if (!book) {
      book = { library, items: s.editions.map((e) => e.id), key, tickets: [] }
      ;(m.paperCases ??= []).push(book)
    }
    book.tickets = writeCase(book.tickets, record)
    m.seq++
    return book.tickets
  }
  return record ? transact('readwrite', accessBook) : transact('readonly', accessBook)
}

// Never reconstruct a missing answer by asking again.
export function ticketAnswer(m: Meta, ctx: Context, t: Ticket, library = presetId) {
  validate(m, ctx)
  if (!t.answerId || !t.executionId) throw Error('旧记录未保存回答标识，无法回放原回答')
  const rows = agentView(m, ctx.role).flatMap((a) =>
    a.turns.filter(
      (v) =>
        v.user === ctx.role &&
        v.answerId === t.answerId &&
        v.paper?.execution?.id === t.executionId &&
        v.paper?.library === library &&
        v.question === t.input.question,
    ),
  )
  if (rows.length !== 1 || !rows[0].paper) throw Error('原回答不可访问，请核对权限和版本')
  return rows[0].paper
}
export function replayTicket(ctx: Context, t: Ticket, library?: string) {
  return transact('readonly', async (m) => ticketAnswer(m, ctx, t, library))
}

import { detailKey, type StoredRetrieval } from './writeRetrieval'
import { canReplay } from '../domain/diagnosisLab'
import { originalDrill } from '../domain/issueReview'
import type { Role } from '../domain/model'
import type { Run } from '../domain/evaluations'

// Call only after the issue board has checked the assignee, target, and frozen dataset.
export async function drillSource(
  m: Meta,
  t: ReadTable | WriteTable,
  creator: Role,
  task: Run,
  ref: string,
  sample: string,
) {
  const saved: StoredRetrieval | undefined = await t('meta').get(detailKey(m, creator, ref))
  const row = task.rows.find((r) => r.id === 'B01')
  const a = row?.attempts.at(-1)
  if (
    !saved ||
    saved.actor !== creator ||
    saved.owner.type !== 'task' ||
    saved.owner.task !== task.id ||
    saved.owner.row !== 'B01' ||
    saved.access !== m.knowledge.accessRevision ||
    task.source ||
    task.state !== '已完成' ||
    row?.status !== '通过' ||
    a?.id !== ref ||
    a.output?.trace.id !== ref ||
    a.output.trace.retrievalVersion !== 1 ||
    saved.snapshot.run !== ref ||
    !canReplay(saved.snapshot) ||
    saved.libraries.some(
      (x) =>
        x.id !== task.target.library ||
        (x.id !== presetId &&
          m.knowledge.libraries.find((l) => l.id === x.id)?.revision !== x.revision),
    )
  )
    throw Error('原记录或授权已变化，请重新核对原执行')
  return { source: saved.snapshot, ...originalDrill(saved.snapshot, sample) }
}
