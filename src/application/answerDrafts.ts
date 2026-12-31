import { agents, official } from '../domain/agents'
import { canViewTurn } from '../domain/citations'
import { evaluationGate } from '../domain/evaluationAccess'
import { presetId } from '../domain/paperSources'
import type { Meta, Role } from '../domain/model'
import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { canListPaperTurn, canInspectAgent } from './agentAnswers'
import { validate, type Context } from './service'

type Input = {
  app: string
  turn: string
  answer: string
  execution: string
  reason: string
  feedback?: string
  revision?: number
}
export type AnswerDraft = {
  id: string
  app: string
  thread: string
  turn: string
  answer: string
  execution: string
  reason: string
  library: string
  version: number
  revision: number
  question: string
  parent?: string
  point?: { claim: string; evidence?: string }
  feedback?: string
  evidence: {
    id: string
    item: string
    v: number
    page: number
    start?: number
    fingerprint?: string
  }[]
  by: Role
  at: number
  published?: string
}
// This queue has its own store key. No answer text, user notes or expected answer are copied.
const index = (m: Meta) => [m.epoch, 'pendingAnswerReviews']
async function all(m: Meta, t: ReadTable | WriteTable): Promise<AnswerDraft[]> {
  return (await t('meta').get(index(m))) ?? []
}
function resolve(m: Meta, r: Role, x: Input, gate = evaluationGate(m, r)) {
  const app = agents(m).find((a) => a.id === x.app)
  const turn = app?.turns.find((t) => t.id === x.turn && t.answerId === x.answer)
  const paper = turn?.paper
  if (
    !app ||
    !turn ||
    !paper?.record ||
    !paper.execution?.id ||
    paper.execution.id !== x.execution ||
    paper.execution.answerId !== x.answer ||
    turn.state !== '已完成' ||
    !official(turn) ||
    paper.library === presetId ||
    !canInspectAgent(app, r) ||
    !canListPaperTurn(m, r, app, turn) ||
    !canViewTurn(m, r, turn, app) ||
    !gate.sources.some((v) => v.library === paper.library && !v.app) ||
    !gate.sources.some((v) => v.library === paper.library && v.app === app.id)
  )
    return
  const prior = app.turns.find(
    (v) =>
      v.id === paper.execution?.parent &&
      v.thread === turn.thread &&
      v.user === turn.user &&
      v.channel === turn.channel &&
      v.paper?.library === paper.library,
  )
  if (
    paper.execution.parent &&
    (!prior || !canListPaperTurn(m, r, app, prior) || !canViewTurn(m, r, prior, app))
  )
    return
  return { turn, paper, prior }
}
export async function answerDrafts(m: Meta, t: ReadTable | WriteTable, r: Role) {
  const gate = evaluationGate(m, r)
  return (await all(m, t)).filter((d) => {
    const ctx = resolve(m, r, d, gate)
    return (
      ctx &&
      ctx.paper.library === d.library &&
      ctx.paper.revision === d.revision &&
      ctx.turn.version === d.version &&
      ctx.turn.question === d.question
    )
  })
}
export function submitAnswerDraft(ctx: Context, x: Input) {
  return transact('readwrite', async (m, t) => {
    validate(m, ctx)
    const source = resolve(m, ctx.role, x)
    if (!source) throw Error('原答或评测编辑权限已变化，请重新打开原轮次')
    const { turn, paper, prior } = source
    const f = turn.feedback
    if (
      x.feedback
        ? !f ||
          f.positive ||
          f.id !== x.feedback ||
          f.revision !== x.revision ||
          !f.categories.includes(x.reason)
        : x.reason !== '原答复核' || (f && !f.positive)
    )
      throw Error('反馈原因已变化，请重新选择')
    const rows = await all(m, t)
    const priorDraft = rows.find(
      (d) => d.app === x.app && d.turn === x.turn && d.answer === x.answer && d.reason === x.reason,
    )
    if (priorDraft) return { id: priorDraft.id, created: false, published: priorDraft.published }
    const row: AnswerDraft = {
      id: crypto.randomUUID(),
      thread: turn.thread,
      app: x.app,
      answer: x.answer,
      turn: x.turn,
      execution: x.execution,
      reason: x.reason,
      library: paper.library,
      version: turn.version,
      revision: paper.revision,
      question: turn.question,
      parent: prior?.id,
      feedback: x.feedback,
      point: x.feedback ? f?.point : undefined,
      evidence: paper.facts.map(({ id, source: s }) => ({
        id,
        item: s.item,
        v: s.v,
        page: s.page,
        start: s.anchorStart,
        fingerprint: s.fingerprint,
      })),
      by: ctx.role,
      at: Date.now(),
    }
    await t('meta').put([row, ...rows], index(m))
    return { id: row.id, created: true, published: undefined }
  })
}
export async function finishDraft(
  m: Meta,
  t: WriteTable,
  r: Role,
  id: string,
  app: string,
  answer: string,
  dataset: string,
) {
  const rows = await all(m, t)
  const d = rows.find((v) => v.id === id && v.app === app && v.answer === answer)
  if (!d || d.published || !resolve(m, r, d)) throw Error('草稿已处理或无权访问，请刷新')
  d.published = dataset
  await t('meta').put(rows, index(m))
}
