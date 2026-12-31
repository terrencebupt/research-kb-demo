import { presetAgentId, presetId } from './paperSources'
import presetData from './researchPreset.json' with { type: 'json' }
import { access, type Turn } from './agents'
import { stale } from './advanced'
import type { Meta, Role } from './model'
import { bound, type Source } from './agents'
import { published, until } from './documents'
import { available, effective, itemLevel, libraryLevel } from './knowledge'

export function canReadUsage(
  m: Meta,
  r: Role,
  guard: NonNullable<import('./consumption').Call['guard']>,
) {
  if (guard.owner !== r || guard.access !== m.knowledge.accessRevision) return false
  if (guard.library === presetId) {
    const app = m.agents?.find((a) => a.id === presetAgentId && a.preset === 'papers')
    const live = app?.versions.at(-1)?.config
    return (
      guard.revision === presetData.revision &&
      !!app &&
      access(app, r) >= 2 &&
      !!live?.rag &&
      bound(live).includes(presetId)
    )
  }
  const l = m.knowledge.libraries.find((v) => v.id === guard.library)
  return (
    !!l?.research &&
    l.revision === guard.revision &&
    l.state === '使用中' &&
    libraryLevel(l, r) >= 5
  )
}

export type Citation = Pick<
  Source,
  'library' | 'item' | 'v' | 'summary' | 'paperRevision' | 'paperApp' | 'paperArchive'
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
  if (!l || !i || i.republishRequired || !available(l, i)) return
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
    (!l.research ||
      stale(l, i) ||
      (!s.paperArchive && (l.revision !== s.paperRevision || current?.n !== s.v)))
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

// P27 already stored the delivered text and source identities. Preserve them
// across a governance action without inventing the missing rubric or review.
export function turnSources(t: Turn) {
  const a = t.paper
  if (
    !a ||
    a.record ||
    a.library === presetId ||
    !t.answerId ||
    a.execution?.answerId !== t.answerId ||
    !t.sources.length ||
    t.sources.length !== a.facts.length ||
    !t.sources.every((s, i) => {
      const x = a.facts[i].source
      return (
        s.library === a.library &&
        s.paperApp &&
        s.paperRevision === a.revision &&
        /^[a-f0-9]{64}$/.test(s.fingerprint ?? '') &&
        s.fingerprint === x.fingerprint &&
        s.item === x.item &&
        s.v === x.v &&
        s.path === x.path &&
        s.anchorStart !== undefined
      )
    })
  )
    return t.sources
  return t.sources.map((x) => ({ ...x, paperArchive: true }))
}
// The same source checks gate the transcript, execution, usage report and re-downloads.
export function canViewTurn(m: Meta, r: Role, t: Turn, app?: import('./agents').Agent) {
  if (app && !access(app, r)) return false
  const usable = (meta: Meta, who: Role, id: string) => {
    const l = meta.knowledge.libraries.find((x) => x.id === id)
    return !!l && l.state === '使用中' && libraryLevel(l, who) >= 2
  }
  const lib = t.paper && m.knowledge.libraries.find((l) => l.id === t.paper?.library)
  const live = app?.versions.at(-1)?.config
  const preset =
    t.paper &&
    app?.preset === 'papers' &&
    t.paper.library === presetId &&
    t.paper.revision === presetData.revision &&
    live?.rag &&
    bound(live).includes(presetId)
  const originals = turnSources(t)
  const citations: Citation[] = [...originals]
  if (t.paper?.record || (t.paper && originals !== t.sources)) {
    const a = t.paper
    // A suppressed comparison may still depend on both papers. Recheck both
    // readers, including the owner of the currently bound application.
    if (
      a.facts.length !== t.sources.length ||
      a.facts.some(
        (f) =>
          !t.sources.some(
            (x) =>
              x.library === a.library &&
              x.item === f.source.item &&
              x.v === f.source.v &&
              x.paperApp === app?.id,
          ),
      )
    )
      return false
    for (const g of a.decision?.guards ?? [])
      citations.push({
        ...g,
        library: a.library,
        paperArchive: true,
        paperRevision: a.revision,
        paperApp: app?.id,
      })
  }
  const changed =
    t.paper &&
    app &&
    (!live?.rag ||
      !bound(live).includes(t.paper.library) ||
      !usable(m, app.owner, t.paper.library) ||
      !canReadAnswer(m, app.owner, citations))
  const hidden =
    (!preset && !!changed) ||
    !canReadAnswer(m, r, citations) ||
    !!(
      !preset &&
      t.paper &&
      (!lib?.research ||
        (!t.paper.record && originals === t.sources && lib.revision !== t.paper.revision) ||
        !usable(m, r, lib.id))
    )

  return !hidden
}
