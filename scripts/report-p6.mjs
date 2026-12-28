import { readFile, writeFile } from 'node:fs/promises'
import { totals, flatten } from '../research/regression.mjs'
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const base = await json(process.argv[2])
const data = await json('artifacts/p6/live/batch.json')
const hold = await json('artifacts/p6/live/holdout.json')
if (!base.complete || data.list.length !== 70 || data.list.some((r, i) => r.id !== base.rows[i].id))
  throw Error('题集不匹配或未完成')
const first = await json('docs/research/p6-holdout-first.json')
const pairs = await json('artifacts/p6/local/pairs.json')
const local = await json('artifacts/p6/local/batch.json')
const signature = (r) =>
  JSON.stringify([
    r.id,
    r.pass,
    r.difference,
    r.wrongVersion,
    r.covered,
    r.correct,
    r.answer?.facts.map((f) => [f.text, f.label, f.source.page]).sort(),
  ])
if (data.list.some((r, i) => signature(r) !== signature(local.list[i])))
  throw Error('本地与模型交付有差异，请先逐题复核并分别报告')
function latency(ms) {
  const sorted = ms.sort((a, b) => a - b)
  return {
    n: ms.length,
    medianMs: sorted[Math.ceil(ms.length / 2) - 1],
    p95Ms: sorted[Math.ceil(ms.length * 0.95) - 1],
  }
}
const output = {
  baselineRevision: base.revision,
  policy: 'P6.1',
  inputHashes: base.hashes,
  localLinkage: pairs,
  parsed: data.details.map(({ version, doi, kind }) => ({ version, doi, kind })),
  latency: {
    fixed: latency(base.rows.map((r) => r.ms)),
    fusionCalls: latency(data.list.filter((r) => r.called).map((r) => r.answer.elapsed)),
  },
  holdoutFirst: Object.fromEntries(first.results.map((r) => [r.id, r.pass])),
  date: base.start.slice(0, 10),
  model: base.model,
  fixed: totals(base.rows),
  fusion: data.totals,
  holdoutRetest: Object.fromEntries(hold.results.map((r) => [r.id, r.pass])),
  rows: data.list.map((r, i) => {
    const x = flatten(base.rows[i])
    return {
      id: r.id,
      fixed: x.pass,
      pass: r.pass,
      issues: r.issues,
      missing: r.missing,
      expected: r.required,
      correct: r.correct,
      cited: r.cited,
      links: r.links,
      landed: r.landed,
      called: r.called,
      failed: r.failed,
      difference: r.difference,
      wrongVersion: r.wrongVersion,
      ms: r.answer?.elapsed,
      tokens: r.answer?.tokens,
      order: r.answer?.selected,
      restored: r.rawMissing,
      evidence: r.answer?.facts.map(
        (f) => f.id + ' ' + f.label + ' ' + f.metric + ' p.' + f.source.page,
      ),
    }
  }),
}
await writeFile('docs/research/p6-results.json', JSON.stringify(output, null, 2) + '\n')
