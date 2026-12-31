import { recordGrade } from '../domain/scoreTrace'
import { tick } from '../domain/generationTrace'
import { captureOf } from '../domain/retrievalTrace'
import { verify } from '../domain/paperVerification'
import { scoreCase, refKey, type Case, type Output, type Dimension } from '../domain/evaluations'
import { textOf } from '../domain/paperQA'
import { writeRetrieval } from './writeRetrieval'
import { capture } from '../domain/supplement'
import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { validate, type Context } from './service'
import { paperShelf } from './paperLinks'
import { beginExecution } from '../domain/paperExecution'
import { checkTransfer, consult, accountDebug } from './paperQuestions'
import {
  bench,
  policy,
  editionId,
  trialInput,
  judge,
  failedRow,
  type ReportRow,
} from '../domain/paperBench'
import { planPaper, type Shelf } from '../domain/paperQA'
import { libraryLevel } from '../domain/knowledge'
import type { Meta, Role } from '../domain/model'

export type Batch = {
  id: string
  owner: Role
  library: string
  revision: number
  access: number
  policy: string
  started: number
  ids: string[]
  remote: boolean
  rows: ReportRow[]
  sources: { item: string; v: number; extraction: string; hash: string; kind: string }[]
}
function sources(s: Shelf) {
  return s.editions
    .map((e) => ({
      item: e.id,
      v: e.n,
      extraction: e.extractionId,
      hash: e.fingerprint || '',
      kind: e.fields.kind,
    }))
    .sort((a, b) => a.item.localeCompare(b.item))
}
export function eligible(b: Batch, m: Meta, ctx: Context, library: string, s: Shelf) {
  return (
    b.owner === ctx.role &&
    b.library === library &&
    b.revision === s.revision &&
    b.access === m.knowledge.accessRevision &&
    b.policy === policy &&
    JSON.stringify(b.sources) === JSON.stringify(sources(s))
  )
}
async function snapshot(m: Meta, t: ReadTable | WriteTable, ctx: Context, library: string) {
  validate(m, ctx)
  const lib = m.knowledge.libraries.find((l) => l.id === library)
  if (!lib?.research || libraryLevel(lib, ctx.role) < 5) throw Error('无科研评测权限')
  const s = await paperShelf(m, t, ctx.role, library, ctx.role)
  // A shared library can also contain unrelated or confidential research.
  s.editions = s.editions.filter((e) => !!editionId(e))
  const allowed = new Set(s.editions.map((e) => e.id))
  s.history = s.history.filter((h) => h.ids.every((id) => allowed.has(id)))
  s.findings = s.findings.filter((f) => f.papers.every((e) => allowed.has(e.id)))
  const runs = (m.paperBatches || []).filter((b) => eligible(b, m, ctx, library, s))
  return { lib, s, runs }
}
export function readBatches(ctx: Context, library: string) {
  return transact('readonly', async (m, t) => (await snapshot(m, t, ctx, library)).runs)
}
export function beginBatch(ctx: Context, library: string, ids: string[], remote: boolean) {
  return transact('readwrite', async (m, t) => {
    const { s } = await snapshot(m, t, ctx, library)
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !bench.some((c) => c.id === id))
    )
      throw Error('请重新选择题集')
    if (!s.editions.length) throw Error('当前库没有匹配的回归原件，请核对论文版本')
    const b: Batch = {
      id: crypto.randomUUID(),
      owner: ctx.role,
      library,
      revision: s.revision,
      access: m.knowledge.accessRevision,
      policy,
      started: Date.now(),
      ids: [...ids],
      remote,
      rows: [],
      sources: sources(s),
    }
    ;(m.paperBatches ??= []).unshift(b)
    m.seq++
    return b
  })
}
async function prepare(
  m: Meta,
  t: ReadTable | WriteTable,
  ctx: Context,
  library: string,
  id: string,
  index: number,
) {
  const { lib, s, runs } = await snapshot(m, t, ctx, library)
  const b = runs.find((r) => r.id === id)
  if (!b || b.rows.length !== index) throw Error('权限、原件或进度已变化，请刷新评测记录')
  const c = bench.find((c) => c.id === b.ids[index])
  if (!c) throw Error('本轮已结束')
  const { q, shelf } = trialInput(s, lib.name, library, c, b.remote)
  const plan = planPaper(shelf, lib.name, q)
  checkTransfer(m, q, plan)
  return { b, c, q, shelf, plan }
}
// Each step is committed independently. No network calls inside IndexedDB transactions.
export async function nextTrial(
  ctx: Context,
  library: string,
  id: string,
  index: number,
  signal: AbortSignal,
) {
  const start = performance.now()
  const { c, q, shelf, plan } = await transact('readonly', (m, t) =>
    prepare(m, t, ctx, library, id, index),
  )
  signal.throwIfAborted()
  const execution = beginExecution(plan, '评测')
  let row: ReportRow
  try {
    const answer = await consult(plan, q, signal, fetch, execution)
    answer.elapsed = Math.round(performance.now() - start)
    const started = tick()
    row = capture(shelf, q, judge(shelf, c, answer))
    const question: Case = { id: c.id, question: q.question, trial: c, evidence: '', expected: '' }
    const out: Output = {
      text: textOf(answer),
      trace: execution,
      paper: { ...row, verification: verify(shelf, c, answer) },
      sources: answer.facts.map((f) => f.source),
      retrieved: answer.facts.map((f) => refKey(f.source)),
    }
    const rules: Dimension[] = ['检索', '回答', '引用']
    recordGrade(
      captureOf(execution)!,
      question,
      out,
      rules,
      scoreCase(question, out, rules),
      policy,
      started,
    )
  } catch (e) {
    signal.throwIfAborted()
    row = failedRow(c, (e as Error).message, !!execution.request)
    row.failureTrace = execution
  }
  return transact('readwrite', async (m, t) => {
    const now = await prepare(m, t, ctx, library, id, index)
    signal.throwIfAborted()
    if (JSON.stringify(plan) !== JSON.stringify(now.plan)) throw Error('证据已变化，请重新评测')
    execution.elapsed = Math.round(performance.now() - start)
    accountDebug(m, ctx.role, library, execution)
    await writeRetrieval(m, t, ctx.role, execution, { type: 'batch', batch: id, library })
    now.b.rows.push(row)
    m.seq++
    return row
  })
}
