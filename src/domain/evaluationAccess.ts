import { access, agents, bound } from './agents'
import { libraryLevel } from './knowledge'
import { attach, cap } from './permissions'
import type { Meta, Role } from './model'
import { presetAgentId, presetId } from './paperSources'

export function canReadPreset(m: Meta, role: Role) {
  return role !== 'qa' && cap(m.knowledge, role, 'knowledge', 'library') >= 2
}
export const evaluationRoles: Role[] = ['a', 'b', 'editor']
export type EvaluationGate = {
  preset: 'none' | 'chat' | 'manage'
  presetEvidence: boolean
  sources: { app: string; library: string }[]
}

// Project only locators. The evaluator checks versions and documents again in its own transaction.
export function evaluationGate(m: Meta, role: Role): EvaluationGate {
  const gate: EvaluationGate = { preset: 'none', presetEvidence: false, sources: [] }
  if (
    !m.sessions[role].active ||
    role === 'c' ||
    (m.directory && !m.directory.people.some((p) => p.id === role && p.enabled))
  )
    return gate
  const apps = agents(m)
  attach(m)
  const demo = apps.find((a) => a.id === presetAgentId)
  const owner = demo?.owner ?? 'a'
  const ownerEnabled =
    (!m.directory || m.directory.people.some((p) => p.id === owner && p.enabled)) &&
    cap(m.knowledge, owner, 'agent', 'agent')
  const canManage = evaluationRoles.includes(role)
  const rank = demo
    ? demo.preset === 'papers' &&
      demo.kind === '对话' &&
      demo.versions.at(-1)?.config.rag &&
      bound(demo.versions.at(-1)!.config).includes(presetId)
      ? access(demo, role)
      : 0
    : role !== 'outside' && cap(m.knowledge, role, 'agent', 'agent')
      ? role === 'a'
        ? 4
        : 1
      : 0
  if (rank && ownerEnabled) {
    gate.presetEvidence = canReadPreset(m, role) && canReadPreset(m, owner)
    gate.preset = rank >= 2 && canManage && gate.presetEvidence ? 'manage' : 'chat'
  }
  if (!canManage) return gate
  if (gate.preset === 'manage') gate.sources.push({ app: presetAgentId, library: presetId })
  const libs = m.knowledge.libraries.filter(
    (l) => l.id !== presetId && l.state === '使用中' && libraryLevel(l, role) >= 2,
  )
  for (const l of libs)
    if (libraryLevel(l, role) >= 5) gate.sources.push({ app: '', library: l.id })
  for (const a of apps) {
    if (a.id === presetAgentId || a.kind !== '对话' || access(a, role) < 2) continue
    const live = a.versions.at(-1)?.config
    if (!live?.rag) continue
    for (const id of bound(live)) {
      const l = libs.find((l) => l.id === id)
      if (l && libraryLevel(l, a.owner) >= 2) gate.sources.push({ app: a.id, library: id })
    }
  }
  return gate
}
