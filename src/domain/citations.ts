import { presetAgentId, presetId } from './paperSources'
import presetData from './researchPreset.json' with { type: 'json' }
import { access } from './agents'
import { stale } from './advanced'
import type { Meta, Role } from './model'
import { bound, type Source } from './agents'
import { published, until } from './documents'
import { available, effective, itemLevel, libraryLevel } from './knowledge'

export type Citation = Pick<
  Source,
  'library' | 'item' | 'v' | 'summary' | 'paperRevision' | 'paperApp'
>

// 聊天历史、导出与再次领取都按同一引用版本复核，历史版本需要追溯权限。
export function citationAccess(m: Meta, r: Role, s: Citation) {
  if (s.library === presetId) {
    const app = m.agents?.find((a) => a.id === presetAgentId && a.preset === 'papers')
    const live = app?.versions.at(-1)?.config
    if (
      s.paperApp !== presetAgentId ||
      !app ||
      !access(app, r) ||
      !live?.rag ||
      !bound(live).includes(presetId) ||
      s.paperRevision !== presetData.revision ||
      !presetData.editions.some((e) => e.id === s.item && e.n === s.v)
    )
      return
    return { level: 2, end: Infinity }
  }
  const l = m.knowledge.libraries.find((l) => l.id === s.library)
  const i = l?.items.find((i) => i.id === s.item)
  if (!l || !i || !available(l, i)) return
  if (s.paperApp) {
    const app = m.agents?.find((a) => a.id === s.paperApp && !a.deleted)
    const live = app?.versions.at(-1)?.config
    if (
      !app ||
      !live?.rag ||
      !bound(live).includes(l.id) ||
      libraryLevel(l, app.owner) < 2 ||
      itemLevel(l, i, app.owner) < 2
    )
      return
  }
  const level = itemLevel(l, i, r)
  const current = published(i)
  if (
    s.paperRevision !== undefined &&
    (!l.research || stale(l, i) || l.revision !== s.paperRevision || current?.n !== s.v)
  )
    return
  const v =
    current?.n === s.v ? current : level >= 4 ? i.versions?.find((x) => x.n === s.v) : undefined
  if (!v?.publishedAt || v.stage !== '处理完成' || !effective(v)) return
  return { level, end: v.end ? until(v.end) : Infinity }
}
export function sourceLevel(m: Meta, r: Role, s: Citation) {
  return citationAccess(m, r, s)?.level ?? 0
}

export const unavailableAnswer = '来源版本暂不可访问'
export function canReadAnswer(m: Meta, r: Role, sources: Citation[]) {
  return sources.every((c) => sourceLevel(m, r, c) >= (c.summary ? 1 : 2))
}
