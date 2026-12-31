import {
  actions,
  diagnose,
  type Diagnosis,
  type DecisionLog,
  type Ruling,
} from '../domain/diagnosis'
import { diagnosisTask } from '../domain/diagnosisLab'
import type { Meta } from '../domain/model'
import { transact, type ReadTable, type WriteTable } from '../infra/database'
import { validate, type Context } from './service'
import { readRun } from './evaluations'
import { agents, access, bound } from '../domain/agents'
import { canReadUsage, canViewTurn } from '../domain/citations'
import { evaluationGate } from '../domain/evaluationAccess'
import { presetId } from '../domain/paperSources'
import { libraryLevel, itemLevel, available, effective } from '../domain/knowledge'
import { published } from '../domain/documents'
import { stale } from '../domain/advanced'
import { detailKey, type StoredRetrieval } from './writeRetrieval'
import { safeText } from '../domain/retrievalTrace'
import type { Snapshot } from '../domain/retrievalTrace'

const rulingKey = (ctx: Context, id: string) => [ctx.epoch, 'diagnosis-v11', ctx.role, id]
export type Assessment = DecisionLog & { diagnosis: Diagnosis }
export type TraceRead =
  | { state: '完成' | '截断'; detail: Snapshot; assessment?: Assessment }
  | { state: '无权查看' | '采集不完整' | '未采集' }
const batchRun = Symbol('authorized run')
export async function readGroup(
  ctx: Context,
  task: string,
  ids: { id: string; version?: number }[],
) {
  return transact('readonly', async (m, t) => {
    const run = await readRun(ctx, m, t, task)
    const tx = { m, t, [batchRun]: run }
    return Promise.all(ids.map((x) => readRetrieval(ctx, x.id, x.version, tx)))
  })
}
export async function readRetrieval(
  ctx: Context,
  id: string,
  version?: number,
  transaction?: {
    m: Meta
    t: ReadTable | WriteTable
    sourceOnly?: boolean
    [batchRun]?: Awaited<ReturnType<typeof readRun>>
  },
): Promise<TraceRead> {
  if (!version) return { state: '未采集' }
  const denied = { state: '无权查看' } as const
  const incomplete = { state: '采集不完整' } as const
  if (version !== 1) return incomplete
  try {
    const read = async (m: Meta, t: ReadTable | WriteTable): Promise<TraceRead> => {
      validate(m, ctx)
      const r = ctx.role
      const saved: StoredRetrieval | undefined = await t('meta').get(detailKey(m, r, id))
      if (!saved) return incomplete
      const { owner, snapshot, libraries } = saved
      if (saved.actor !== r || saved.access !== m.knowledge.accessRevision) return denied
      if (
        snapshot.schema !== 1 ||
        snapshot.run !== id ||
        snapshot.nodes.length !== 8 ||
        snapshot.nodes.some(
          (n, i) =>
            n.number !== i + 1 ||
            n.id !== id + '/N0' + (i + 1) ||
            [...n.input, ...n.output.map((x) => x.id), ...n.excluded.map((x) => x.id)].some(
              (k) => !snapshot.evidence[k],
            ),
        )
      )
        return incomplete
      const gate = evaluationGate(m, r)
      let binder = r
      if (owner.type === 'task') {
        const cached = transaction?.[batchRun]
        const run = cached?.id === owner.task ? cached : await readRun(ctx, m, t, owner.task)
        const row = run.rows.find((x) => x.id === owner.row)
        if (
          !row?.attempts.some(
            (a) =>
              a.id === id &&
              [a.output?.trace, a.output?.checksTrace, a.failure].some((x) => x?.id === id),
          )
        )
          return denied
        const attempt = row.attempts.find((a) => a.id === id)
        if (snapshot.generation && attempt?.review) {
          const { at, by, note } = attempt.review
          snapshot.generation.reviews = [
            { at, by, note: safeText(note), pass: !!attempt.checks.人工评审 },
          ]
        }
        binder = agents(m).find((a) => a.id === run.target.app)?.owner ?? r
      } else if (owner.type === 'turn') {
        const app = agents(m).find((a) => a.id === owner.app)
        const turn = app?.turns.find(
          (x) => x.user === r && (x.paper?.execution?.id === id || x.localExecution?.id === id),
        )
        if (!app || !turn || access(app, r) < 2 || !canViewTurn(m, r, turn, app)) return denied
        binder = turn.debug ? r : app.owner
        const config = turn.debug ?? app.versions.at(-1)?.config
        if (!config || libraries.some((l) => !bound(config).includes(l.id))) return denied
      } else if (owner.type === 'debug') {
        const event = m.paperDebugRuns?.find((x) => x.id === id)
        if (!event || !canReadUsage(m, r, event.guard)) return denied
      } else if (owner.type === 'batch') {
        const b = m.paperBatches?.find(
          (b) => b.id === owner.batch && b.owner === r && b.library === owner.library,
        )
        if (
          !b?.rows.some((row) => row.answer?.execution?.id === id || row.failureTrace?.id === id) ||
          !gate.sources.some((x) => !x.app && x.library === owner.library)
        )
          return denied
      } else return denied
      for (const ref of libraries) {
        if (ref.id === presetId) {
          if (gate.preset !== 'manage') return denied
          continue
        }
        const l = m.knowledge.libraries.find((l) => l.id === ref.id)
        if (
          !l ||
          l.revision !== ref.revision ||
          l.state !== '使用中' ||
          libraryLevel(l, r) < 2 ||
          libraryLevel(l, binder) < 2
        )
          return denied
        for (const entry of Object.values(snapshot.evidence)) {
          if (entry.library !== l.id) continue
          const item = l.items.find((i) => i.id === entry.item)
          const v = item && published(item)
          if (
            !item ||
            !v ||
            v.n !== entry.v ||
            !effective(v) ||
            !available(l, item) ||
            stale(l, item) ||
            itemLevel(l, item, r) < 2 ||
            itemLevel(l, item, binder) < 2
          )
            return denied
        }
      }
      if (Object.values(snapshot.evidence).some((x) => !libraries.some((l) => l.id === x.library)))
        return denied
      const result: TraceRead = { state: snapshot.truncated ? '截断' : '完成', detail: snapshot }
      if (
        owner.type === 'task' &&
        !transaction?.sourceOnly &&
        snapshot.generation?.nodes[13]?.state !== '跳过'
      ) {
        let basis = snapshot
        if (snapshot.path === '回放' && snapshot.original && snapshot.generation) {
          const original = await readRetrieval(ctx, snapshot.original, 1, {
            m,
            t,
            sourceOnly: true,
          })
          if (original.state === '完成' && original.detail.generation) {
            basis = {
              ...original.detail,
              truncated: snapshot.truncated,
              generation: {
                ...original.detail.generation,
                grade: snapshot.generation.grade,
                bindings: snapshot.generation.bindings,
                nodes: {
                  ...original.detail.generation.nodes,
                  12: snapshot.generation.nodes[12],
                  13: snapshot.generation.nodes[13],
                },
              },
            }
          } else basis = { ...snapshot, truncated: '原执行不可核查' }
        }
        result.assessment = {
          diagnosis: diagnose(basis),
          canReview: ['a', 'editor'].includes(r),
          history: (await t('meta').get(rulingKey(ctx, id))) ?? [],
        }
      }
      return result
    }
    return transaction ? await read(transaction.m, transaction.t) : await transact('readonly', read)
  } catch {
    return denied
  }
}

export type ReviewInput = {
  version: number
  branch: number
  decision: string
  note: string
  advice: string
  sample?: string
}
export function reviewDiagnosis(ctx: Context, id: string, input: ReviewInput) {
  return transact('readwrite', async (m, t) => {
    const record = await readRetrieval(ctx, id, 1, { m, t })
    if (record.state !== '完成' || !record.assessment?.canReview) throw Error('当前无法复核该记录')
    const { history, diagnosis } = record.assessment
    if (input.version !== history.length) throw Error('复核记录已更新，请刷新后再提交')
    const assessment = input.sample
      ? diagnosisTask(record.detail).find((row) => row.id === input.sample)
      : undefined
    if (input.sample && !assessment) throw Error('演练样本不存在')
    const d = assessment ? diagnose(assessment.snapshot) : diagnosis
    const branch = d.findings[input.branch]
    if (!Number.isInteger(input.branch) || (!branch && (input.branch !== 0 || d.findings.length)))
      throw Error('请重新选择分支')
    if (
      !actions.includes(input.decision) ||
      !input.note.trim() ||
      input.note.length > 500 ||
      input.advice.length > 500
    )
      throw Error('请选择判定并填写依据，每项不超过 500 字')
    const row: Ruling = {
      sample: input.sample,
      by: ctx.role,
      at: Date.now(),
      decision: input.decision,
      note: safeText(input.note.trim()),
      advice: safeText(input.advice.trim()),
      branch: input.branch,
      basis: branch
        ? [
            branch.fact,
            branch.kind,
            branch.first ? 'N' + String(branch.first).padStart(2, '0') : branch.range?.join('–'),
          ].join(' · ')
        : d.status,
    }
    const next = [...history, row]
    await t('meta').put(next, rulingKey(ctx, id))
    return next
  })
}
