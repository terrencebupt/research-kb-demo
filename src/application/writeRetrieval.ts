import { complete } from '../domain/generationTrace'
import { appendDetail, type WriteTable } from '../infra/database'
import type { Execution } from '../domain/paperExecution'
import type { Meta, Role } from '../domain/model'
import { bounded, captureOf, type Snapshot } from '../domain/retrievalTrace'
import { presetId } from '../domain/paperSources'

type Owner =
  | { type: 'turn'; app: string }
  | { type: 'task'; task: string; row: string }
  | { type: 'debug'; library: string }
  | { type: 'batch'; batch: string; library: string }
export type StoredRetrieval = {
  owner: Owner
  actor: Role
  access: number
  libraries: { id: string; revision: number }[]
  snapshot: Snapshot
}
export const detailKey = (m: Meta, r: Role, id: string) => [m.epoch, 'retrieval-v1', r, id]
export async function writeRetrieval(
  m: Meta,
  t: WriteTable,
  r: Role,
  e: Execution,
  owner: Owner,
  key: object = e,
  attempt = 1,
  retryOf?: string,
) {
  const log = captureOf(key)
  if (!log) return
  e.retrievalVersion = 1
  try {
    complete(log, e)
    const snapshot = log.freeze(e, attempt, retryOf)
    const first = snapshot.nodes[0].fields
    const ids = new Set([
      ...(typeof first.库 === 'string' ? [first.库] : Array.isArray(first.库) ? first.库 : []),
      ...Object.values(snapshot.evidence).map((x) => x.library),
    ])
    const libraries = [...ids].map((id) => ({
      id,
      revision:
        id === presetId
          ? e.revision
          : (m.knowledge.libraries.find((l) => l.id === id)?.revision ?? -1),
    }))
    Object.assign(first, {
      执行身份: r,
      授权修订: m.knowledge.accessRevision,
      库版本: libraries.map((l) => l.id + ' r' + l.revision),
      执行来源: e.origin,
    })
    const request =
      owner.type === 'task'
        ? owner.task
        : owner.type === 'batch'
          ? owner.batch
          : owner.type === 'turn'
            ? owner.app
            : undefined
    if (request) first[owner.type === 'turn' ? '应用 ID' : '任务 ID'] = request
    if (owner.type === 'task') first.题号 = owner.row
    const data: StoredRetrieval = {
      actor: r,
      owner,
      access: m.knowledge.accessRevision,
      libraries,
      snapshot: bounded(snapshot),
    }
    await appendDetail(m, t, { key: detailKey(m, r, e.id), value: data })
  } catch {
    // The small pointer is deliberate. On-demand reading distinguishes missing
    // detail from executions made before capture existed.
  }
}
