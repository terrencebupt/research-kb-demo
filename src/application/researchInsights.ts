import { libraryLevel } from '../domain/knowledge'
import { beijing } from '../domain/documents'
import { paperWorks } from '../domain/paperQA'
import { pendingStatus } from '../domain/paperConflicts'
import { canReadUsage, canViewTurn } from '../domain/citations'
import { agents } from '../domain/agents'
import { activityKind, type ActivityKind } from '../domain/consumption'
import type { Meta, Role } from '../domain/model'
import type { ReadTable, WriteTable } from '../infra/database'
import { paperShelf } from './paperLinks'
import { canInspectAgent, canListPaperTurn } from './agentAnswers'
import { catalog, readRun } from './evaluations'
import type { Context } from './service'

// Only aggregate authorized records, never return snippets, review notes or raw task content.
export async function researchStock(m: Meta, t: ReadTable | WriteTable, r: Role) {
  const rows = []
  for (const l of m.knowledge.libraries) {
    if (!l.research || l.state !== '使用中' || l.personal || libraryLevel(l, r) < 2) continue
    const s = await paperShelf(m, t, r, l.id, r)
    const findings = s.findings.filter((f) => f.papers.every((e) => e.editable))
    const review = libraryLevel(l, r) >= 4
    rows.push({
      id: l.id,
      name: l.name,
      documents: s.editions.length,
      studies: paperWorks(s).length,
      findings: review ? findings.length : undefined,
      pending: review ? findings.filter((f) => pendingStatus(f.status)).length : undefined,
    })
  }
  return rows
}

export async function researchActivity(m: Meta, t: ReadTable | WriteTable, ctx: Context) {
  const seen = new Set<string>()
  const entries: import('../domain/receipts').Activity[] = []
  function add(
    id: string,
    time: number,
    kind: ActivityKind,
    request?: import('../domain/paperExecution').Execution['request'],
  ) {
    if (!id || seen.has(id)) return
    seen.add(id)
    entries.push({ id, day: beijing(time).slice(0, 10), kind, request })
  }
  const r = ctx.role
  for (const app of agents(m)) {
    if (!canInspectAgent(app, r)) continue
    for (const turn of app.turns) {
      const e = turn.paper?.execution
      if (
        turn.state === '已完成' &&
        e &&
        canListPaperTurn(m, r, app, turn) &&
        canViewTurn(m, r, turn, app)
      )
        add(e.id, e.started, activityKind(e), e.request)
    }
  }
  for (const row of m.paperDebugRuns ?? [])
    if (canReadUsage(m, r, row.guard)) add(row.id, row.at, row.kind, row.request)
  const c = await catalog(ctx, m, t)
  for (const entry of c.tasks) {
    if (entry.target.kind !== '科研') continue
    let run
    try {
      run = await readRun(ctx, m, t, entry.id, true)
    } catch (e) {
      if (e instanceof Error && /应用、授权|原记录授权|未找到任务/.test(e.message)) continue
      throw e
    }
    for (const row of run.rows)
      for (const a of row.attempts) {
        if (!a.ended) continue
        const e = a.output?.checksTrace ?? a.output?.trace ?? a.failure
        if (!e) continue
        if (run.source) add(a.id, a.started, run.inject === row.id ? '模拟故障' : '历史回放')
        else add(e.id, e.started, activityKind(e), e.request)
      }
  }
  return entries
}
