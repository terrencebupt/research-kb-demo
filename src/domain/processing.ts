import type { Version } from './documents'
import { available, type LibraryView } from './knowledge'
import type { Job, Studio } from './pipeline'
import { allows } from './flowAccess'
import type { Role } from './model'
export const runPath = '/knowledge-production/processing/runs'
export const receiptPath = (library: string, item?: string, v?: number, batch?: string) => ({
  path: runPath,
  query: { source: 'files', library, item, v, batch },
})
export function canInspect(l: LibraryView) {
  return l.level >= 4 && l.state === '使用中' && l.type === '通用知识库' && !l.sample
}
export function canOpenReceipts(
  l: LibraryView,
  data?: { rights: string[]; studio: Studio; context: { role: Role } } | null,
) {
  return (
    canInspect(l) &&
    !!data?.rights.includes('flow.查看') &&
    data.studio.flows.some((f) => allows(f, data.context.role, 'logs'))
  )
}
export function receiptVersions(l: LibraryView, item?: string, revision?: number, batch?: string) {
  if (!canInspect(l)) return []
  return l.items.flatMap((i) =>
    i.kind === 'file' && i.access >= 4 && available(l, i) && (!item || i.id === item)
      ? (i.versions ?? [])
          .filter(
            (v) =>
              !!v.source &&
              !!v.batch &&
              (!revision || revision === v.n) &&
              (!batch || v.batch === batch),
          )
          .map((v) => ({ i, v }))
      : [],
  )
}
export function linkedJob(jobs: Job[], library: string, item: string, v: Version) {
  if (!v.flowJob) return
  const match = (r?: { library: string; item: string; version: number }) =>
    !!r && r.library === library && r.item === item && r.version === v.n
  return jobs.find((j) => j.id === v.flowJob && (match(j.exec?.source) || j.receipts?.some(match)))
}
export function receiptStatus(v: Version, missing: boolean, held: boolean) {
  if (missing) return '原件异常'
  if (v.stage !== '处理完成') return v.stage
  if (held) return '待重新发布'
  return v.publishedAt ? '已发布' : '未发布'
}
export function receiptScope(q: Record<string, unknown>) {
  const single = (k: string) => typeof q[k] === 'string' && !!q[k] && q[k].trim() === q[k]
  const item = q.item !== undefined,
    revision = q.v !== undefined,
    batch = q.batch !== undefined
  if (
    (q.library !== undefined && !single('library')) ||
    ((item || revision || batch) && !single('library')) ||
    item !== revision ||
    (item &&
      (!single('item') ||
        !single('v') ||
        !/^[1-9]\d*$/.test(String(q.v)) ||
        !Number.isSafeInteger(Number(q.v)))) ||
    (batch && !single('batch'))
  )
    return
  return {
    item: q.item as string | undefined,
    revision: revision ? Number(q.v) : undefined,
    batch: q.batch as string | undefined,
  }
}
