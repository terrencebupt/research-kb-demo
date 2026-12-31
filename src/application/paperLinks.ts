import { originalFor } from '../domain/paperManifest'
import { stale } from '../domain/advanced'
import { findingsFor } from './paperConflicts'
import { extractResults } from '../domain/paperClaims'
import { itemLevel, available, effective, kbView } from '../domain/knowledge'
import { published } from '../domain/documents'
import type { Meta, Role } from '../domain/model'
import type { ReadTable, WriteTable } from '../infra/database'
import type { PaperRecord } from '../domain/paper'
import { paperSignals, type Edition, type HistoryEntry, type Decision } from '../domain/paperLinks'

export type LinkIntent = {
  op: 'paperLink'
  item: string
  other: string
  decision: Decision
  basis: string
}
async function load(
  m: Meta,
  t: ReadTable | WriteTable,
  who: Role,
  library: string,
  only?: string[],
  qaOwner?: Role,
) {
  const lib = kbView(m.knowledge, who).libraries.find((l) => l.id === library)
  if (!lib?.research || lib.state !== '使用中') throw Error('科研知识库不可用')
  const editions: Edition[] = []
  const stamps = new Map<string, string>()
  const original = m.knowledge.libraries.find((l) => l.id === library)!
  for (const i of lib.items) {
    if (qaOwner) {
      const item = original.items.find((x) => x.id === i.id)
      if (
        !item ||
        i.access < 2 ||
        itemLevel(original, item, qaOwner) < 2 ||
        stale(original, item) ||
        published(item)?.stage !== '处理完成'
      )
        continue
    }
    if (only && !only.includes(i.id)) continue
    const v = published(i)
    if (!v?.publishedAt || v.format !== 'pdf' || !v.source || !effective(v) || !available(lib, i))
      continue
    const data: { paper?: PaperRecord; text: string } | undefined = await t('versions').get([
      m.epoch,
      'kb',
      lib.id,
      i.id,
      v.n,
    ])
    const p = data?.paper
    if (!p) continue
    const blob = await t('files').get([m.epoch, 'kb', lib.id, i.id, v.source])
    if (!blob?.size || blob.size !== v.bytes) continue
    const listed = originalFor(p)
    const imported =
      listed &&
      m.paperInstall?.library === library &&
      m.paperInstall.slots[listed.id]?.item === i.id &&
      (['title', 'authors', 'doi', 'kind'] as const).every((k) => p.fields[k] === p.detected[k])
        ? listed.topic
        : undefined
    stamps.set(i.id, JSON.stringify([v.n, p.extractionId, p.fingerprint, p.fields]))
    editions.push({
      id: i.id,
      imported,
      extractionId: p.extractionId,
      fingerprint: p.fingerprint,
      results: extractResults(p, data.text),
      n: v.n,
      name: v.title,
      fields: p.fields,
      editable: lib.level >= 4 && i.access >= 4,
      ...paperSignals(data.text),
      anchors: p.anchors,
      truncated: p.truncated,
    })
  }
  return { editions, stamps, revision: lib.revision }
}

export async function paperShelf(
  m: Meta,
  t: ReadTable | WriteTable,
  who: Role,
  library: string,
  qaOwner?: Role,
) {
  const { editions, stamps, revision } = await load(m, t, who, library, undefined, qaOwner)
  const history: HistoryEntry[] = []
  for (const h of m.paperDecisions || []) {
    if (h.library !== library || !h.ids.every((id) => stamps.has(id))) continue
    history.push({
      event: h.event,
      basis:
        !qaOwner && h.ids.every((id) => editions.some((e) => e.id === id && e.editable))
          ? h.basis
          : undefined,
      ids: h.ids,
      revisions: h.revisions,
      decision: h.decision,
      editor: h.editor,
      at: h.at,
      current: h.ids.every((id, i) => stamps.get(id) === h.stamps[i]),
    })
  }
  const lib = m.knowledge.libraries.find((l) => l.id === library)!
  const findings = findingsFor(m, lib, who, editions, history)
  // Keep superseded decisions inspectable after a split or reparse. Never
  // return raw stamps (which may include previously visible metadata).
  const editable = new Set(editions.filter((e) => e.editable).map((e) => e.id))
  const active = new Set(findings.flatMap((f) => [f.stamp, f.legacy]))
  const archive = qaOwner
    ? []
    : (m.paperReviews ?? [])
        .filter(
          (r) =>
            r.library === library &&
            !active.has(r.stamp) &&
            r.items.every((id) => editable.has(id)),
        )
        .map(
          ({
            issueId,
            items,
            endpoint,
            category,
            revisions,
            actor,
            action,
            assignee,
            note,
            at,
          }) => ({
            issueId,
            endpoint,
            category,
            actor,
            action,
            assignee,
            note,
            at,
            documents: items.map(
              (id, i) =>
                editions.find((e) => e.id === id)!.name +
                (revisions?.[i] ? ' · v' + revisions[i] : ''),
            ),
          }),
        )
  return { editions, history, revision, findings, archive }
}

export async function decidePaperLink(
  m: Meta,
  t: WriteTable,
  who: Role,
  library: string,
  x: LinkIntent,
  editor: string,
  at: string,
) {
  if (x.item === x.other || !['link', 'separate', 'reset'].includes(x.decision))
    throw Error('请选择两份不同的发表稿')
  const ids: [string, string] = [x.item, x.other]
  const { editions, stamps } = await load(m, t, who, library, ids)
  if (editions.length !== 2 || !editions.every((e) => e.editable))
    throw Error('需对两份有效发表稿具有编辑权限')
  const basis = typeof x.basis === 'string' ? x.basis.trim() : ''
  if (!basis || basis.length > 300) throw Error('请填写关联依据，最多 300 字')
  const revision = (id: string) => editions.find((e) => e.id === id)!.n
  ;(m.paperDecisions ??= []).unshift({
    library,
    event: crypto.randomUUID(),
    ids,
    decision: x.decision,
    basis,
    editor,
    at,
    revisions: [revision(x.item), revision(x.other)],
    stamps: [stamps.get(x.item)!, stamps.get(x.other)!],
  })
}
