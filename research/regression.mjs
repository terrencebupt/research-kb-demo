import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile, rename, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { cases } from './evaluation.mjs'
import fifty from '../docs/research/blind-50.json' with { type: 'json' }
import { config } from './model.mjs'
import { evaluateOne } from './audit.mjs'
import { preflight, runOne } from './blind.mjs'

export const suite = [...cases, ...fifty]
export function flatten(r) {
  const q = r.quality ?? r.final,
    c = suite.find((c) => c.id === r.id)
  const required = c.required_facts ?? c.required
  const raw = r.plan?.claims ?? [],
    out = r.delivered ?? r.output
  const miss = required.filter((k) => !r.constraints?.available?.includes(k))
  return {
    id: r.id,
    pass: q.answer ?? r.pass,
    intent: q.intent ?? r.intent,
    change: r.quality ? q.change : r.positive ? r.complete : null,
    correct: q.correct,
    cited: q.cited,
    covered: q.covered,
    required: q.required,
    blocked: r.state === 'blocked',
    failed: ['request', 'format'].includes(r.state),
    missingCandidates: miss,
    rawMissing: required.filter((k) => !raw.some((x) => x.fact === k)),
    rawAction: r.plan?.action,
    action: out?.action,
    added: out?.added ?? [],
    ms: r.ms,
    tokens: r.tokens,
  }
}
export function totals(rows) {
  const list = rows.map(flatten)
  const sum = (k) => list.reduce((n, r) => n + Number(r[k] ?? 0), 0)
  return {
    n: rows.length,
    pass: sum('pass'),
    intent: sum('intent'),
    change: sum('change'),
    positive: list.filter((x) => x.change != null).length,
    correct: sum('correct'),
    cited: sum('cited'),
    covered: sum('covered'),
    required: sum('required'),
    blocked: sum('blocked'),
    failed: sum('failed'),
    missed: list.filter((x) => x.missingCandidates.length).length,
    supplemented: list.filter((x) => x.added.length).length,
    reclassified: list.filter((x) => x.action && x.action !== x.rawAction).length,
    tokens: sum('tokens'),
    bad: list.filter((x) => !x.pass).map((x) => x.id),
  }
}
function revision() {
  try {
    return execFileSync('git', ['rev-parse','HEAD'], {encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
  } catch {
    return 'source-archive'
  }
}
async function main() {
  preflight()
  assert.equal(cases.length, 20)
  assert.equal(new Set(suite.map((c) => c.id)).size, 70)
  const files = [
    'docs/research/research-gold.json',
    'docs/research/blind-50.json',
    ...['quality', 'evaluation', 'audit', 'blind', 'blind-score', 'scope', 'targets', 'model', 'data'].map(
      (x) => 'research/' + x + '.mjs',
    ),
  ]
  const hashes = {}
  for (const f of files)
    hashes[f] = createHash('sha256')
      .update(await readFile(f))
      .digest('hex')
  if (!process.argv.includes('--live'))
    return console.log('70 题结构检查通过。添加 --live 启用 DeepSeek 实测。')
  const cfg = config()
  assert(
    cfg.enabled &&
      cfg.deepseek &&
      cfg.model === 'deepseek-flash' &&
      cfg.url === 'https://api.deepseek.com/chat/completions',
    '请核对本地 DeepSeek 配置',
  )
  const start = new Date().toISOString()
  const dir = 'artifacts/regression/' + start.replaceAll(':', '-')
  await mkdir(dir, { recursive: true })
  const run = {
    start,
    revision: revision(),
    hashes,
    model: cfg.model,
    temperature: 0,
    variant: 'guided',
    complete: false,
    rows: [],
  }
  console.log(dir)
  let failures = 0
  for (const [i, c] of suite.entries()) {
    const r = i < cases.length ? await evaluateOne(c, 'guided', cfg) : await runOne(c, cfg)
    run.rows.push(r)
    const x = flatten(r)
    failures = x.failed ? failures + 1 : 0
    run.totals = totals(run.rows)
    run.complete = run.rows.length === suite.length
    run.updated = new Date().toISOString()
    await writeFile(dir + '/trace.part', JSON.stringify(run, null, 2) + '\n')
    await rename(dir + '/trace.part', dir + '/trace.json')
    console.log(run.rows.length, c.id, r.state, x.pass ? 'OK' : 'FAIL', r.ms, r.tokens)
    if (failures >= 3 || ['auth', 'balance'].includes(r.error)) {
      process.exitCode = 1
      break
    }
  }
  console.log(run.totals)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
