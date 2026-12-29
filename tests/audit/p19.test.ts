import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { openPreset, askPreset } from '../../src/application/researchPreset'
import { publicTrial } from '../../src/application/paperTracking'
import { fingerprintOf } from '../../src/domain/paperEvidence'
import { editionId, bench, type ReportRow } from '../../src/domain/paperBench'
import { matchEvidence, previewHistory, type Original } from '../../src/domain/paperReconcile'
const baseline = {
  reconcile: { summaries: ['B01', 'C06', 'C07', 'C09', 'C10'], order: ['V01', 'S02'] },
}

const shelf = openPreset()
const manifest = shelf.editions.map((e) => ({
  version: editionId(e),
  hash: e.fingerprint!,
  doi: e.fields.doi,
  kind: e.fields.kind,
}))
it('仅接受唯一、版本和原件指纹一致、锚点和指标同时通过的证据', () => {
  const a = askPreset(shelf, { question: '穿心莲提取物能显著降低肺炎发生率吗？' })
  const f = a.facts[0]
  expect(matchEvidence(shelf, f, manifest).status).toBe('已核对')
  const e = shelf.editions.find((x) => x.id === f.source.item)!
  expect(matchEvidence({ ...shelf, editions: [...shelf.editions, e] }, f, manifest)).toEqual({
    status: '歧义',
  })
  for (const delta of [
    { v: 100 },
    { fingerprint: 'not-matched' },
    { anchorStart: -1 },
    { quote: '未知' },
    { page: 99 },
  ]) {
    expect(matchEvidence(shelf, { ...f, source: { ...f.source, ...delta } }, manifest)).toEqual({
      status: '未匹配',
    })
  }
  expect(matchEvidence(shelf, { ...f, metric: '无关指标' }, manifest)).toEqual({ status: '未匹配' })
  expect(
    matchEvidence(shelf, { ...f, source: { ...f.source, fingerprint: undefined } }, manifest),
  ).not.toHaveProperty('target')
  expect(matchEvidence(shelf, f, [])).not.toHaveProperty('target')
})
const file = process.env.P17_LIVE_BATCH
const root = process.env.AIS_PAPER_DIR
if (file && root)
  it('在副本上逐题核对 P6 和六份原件，保留差异及历史缺测', async () => {
    const original = await readFile(file, 'utf8')
    const { details, list }: { details: Omit<Original, 'hash'>[]; list: ReportRow[] } =
      JSON.parse(original)
    const proofs = await Promise.all(
      details.map(async (d) => {
        const e = shelf.editions.find((e) => editionId(e) === d.version)!
        const bytes = await readFile(root + '/' + e.name)
        const hash = await fingerprintOf(new Uint8Array(bytes).buffer)
        expect(hash).toEqual(e.fingerprint)
        return { ...d, hash }
      }),
    )
    expect(new Set(proofs.map((p) => p.hash)).size).toBe(6)
    const copy = structuredClone(list)
    const preview = previewHistory(shelf, copy, proofs)
    expect(copy).toEqual(list)
    expect(await readFile(file, 'utf8')).toBe(original)
    expect(preview.map((r) => r.id).sort()).toEqual(bench.map((b) => b.id).sort())
    const changes: string[] = [],
      order: string[] = []
    for (const row of preview) {
      const now = publicTrial(shelf, row.id).answer!
      if (now.summary !== row.summary) changes.push(row.id)
      const signature = (a: typeof now) =>
        a.facts.map((f) => JSON.stringify([f.id, f.metric, f.text, f.source.page, f.source.quote]))
      const left = signature(list.find((v) => v.id === row.id)!.answer!),
        right = signature(now)
      if (JSON.stringify(left) !== JSON.stringify(right)) order.push(row.id)
      expect(left.sort()).toEqual(right.sort())
      expect(row.log?.length).toBeGreaterThan(0)
    }
    expect(changes.sort()).toEqual([...baseline.reconcile.summaries].sort())
    expect(order.sort()).toEqual([...baseline.reconcile.order].sort())
    const all = preview.flatMap((r) => r.checks)
    expect(all).toHaveLength(147)
    expect(all.filter((c) => c.status === '缺历史指纹')).toHaveLength(147)
    expect(all.some((c) => 'target' in c)).toBe(false)
  })
