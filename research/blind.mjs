import { config, infer, ServiceError } from './model.mjs'
import { grade } from './blind-score.mjs'
export { grade }
import gold from '../docs/research/research-gold.json' with { type: 'json' }
import holdout from '../docs/research/blind-50.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdir, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
export const groups = {
  V: '单版本限定',
  C: '结论差异',
  S: '无变化对照',
  T: '错误前提',
  F: '追问与切换',
  D: '证据边界',
}
export const labels = {
  binding: '观点跨版错引',
  scope: '越过限定版本',
  study: '论文选错',
  locator: '同版指标或行错引',
  invalid: '无效引用',
  unavailable: '引用缺失来源',
  extra: '越出指标范围',
  missing: '漏必需观点',
  notice: '缺撤回声明',
  delta: '差异判断不符',
  boundary: '证据边界不符',
  blocked: '服务端拦截',
  format: '格式错误',
  request: '请求失败',
}
const fact = (k) => (Object.hasOwn(gold.facts, k) ? gold.facts[k] : undefined)
const version = (k) => fact(k)?.version_id
const positive = (c) => ['method', 'significance'].includes(c.difference)
const normalize = (q) => q.toLowerCase().replace(/[\s\p{P}]/gu, '')
export function preflight() {
  const questions = new Set(gold.cases.map((x) => normalize(x.question)))
  assert.equal(holdout.length, 50)
  assert.equal(new Set(holdout.map((c) => c.id)).size, 50)
  for (const c of holdout) {
    assert(!questions.has(normalize(c.question)))
    questions.add(normalize(c.question))
    assert(groups[c.id[0]] && c.action && c.selected)
    for (const k of [...c.required, ...c.optional]) {
      assert.equal(version(k)[0], c.study)
      assert(!c.remove.includes(fact(k).evidence_ids[0]))
    }
    for (const id of c.remove) assert(Object.hasOwn(gold.evidence, id))
    if (c.required.some((k) => version(k) === 'B.pre.v1')) assert(c.required.includes('withdraw'))
    if (positive(c) || c.difference === 'unchanged')
      assert(new Set(c.required.filter((k) => k !== 'withdraw').map(version)).size === 2)
  }
  return Object.fromEntries(
    Object.keys(groups).map((g) => [g, holdout.filter((c) => c.id.startsWith(g)).length]),
  )
}
export function metrics(list) {
  const count = (fn) => list.filter(fn).length
  const sum = (fn) => list.reduce((a, r) => a + fn(r), 0)
  const has = (r, k, where = 'final') => r[where]?.tags.includes(k)
  const latency = list.map((r) => r.ms).sort((a, b) => a - b)
  const pos = count((r) => r.positive)
  return {
    n: list.length,
    pass: count((r) => r.pass),
    intent: count((r) => r.intent),
    delivered: count((r) => r.state === 'delivered'),
    blocked: count((r) => r.state === 'blocked'),
    failed: count((r) => ['format', 'request'].includes(r.state)),
    positive: pos,
    recognized: count((r) => r.positive && r.recognized),
    complete: count((r) => r.complete),
    controls: count((r) => r.id[0] === 'S'),
    unchanged: count((r) => r.id[0] === 'S' && r.recognized),
    falseAlarm: count((r) => r.id[0] === 'S' && r.signaled),
    rawCited: sum((r) => r.raw?.cited || 0),
    rawCorrect: sum((r) => r.raw?.correct || 0),
    correct: sum((r) => r.final.correct),
    cited: sum((r) => r.final.cited),
    covered: sum((r) => r.final.covered),
    required: sum((r) => r.final.required),
    rawBinding: count((r) => has(r, 'binding', 'raw')),
    binding: count((r) => has(r, 'binding')),
    rawScope: count((r) => has(r, 'scope', 'raw')),
    scope: count((r) => has(r, 'scope')),
    rawStudy: count((r) => has(r, 'study', 'raw')),
    study: count((r) => has(r, 'study')),
    supplements: count((r) => r.output?.added?.length),
    tokens: sum((r) => r.tokens || 0),
    median: list.length
      ? (latency[Math.floor(list.length / 2)] + latency[Math.floor((list.length - 1) / 2)]) / 2
      : null,
  }
}
const safe = (k) => (typeof k === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(k) ? k : null)
export async function runOne(c, cfg, transport) {
  const input = { work: c.selected, question: c.question, previous: c.previous, remove: c.remove }
  const started = Date.now(),
    trace = {}
  let out, error
  try {
    out = await infer(input, cfg, {
      variant: 'guided',
      transport,
      observe: (x) => Object.assign(trace, x),
    })
  } catch (e) {
    if (!(e instanceof ServiceError)) throw e
    error = e.message
  }
  const plan = trace.plan
    ? {
        action: safe(trace.plan.action),
        work: safe(trace.plan.work),
        claims: Array.isArray(trace.plan.claims)
          ? trace.plan.claims.map((x) => ({ fact: safe(x?.fact), source: safe(x?.source) }))
          : null,
      }
    : null
  return {
    ...grade(c, plan, out, error),
    ms: Date.now() - started,
    model: trace.model,
    tokens: trace.tokens,
    finish: trace.finish,
    plan,
    constraints: trace.constraints,
    error,
    output: out
      ? {
          action: out.action,
          work: out.work,
          difference: out.difference,
          message: out.message,
          claims: out.claims,
          added: out.addedFacts,
        }
      : null,
  }
}
async function main() {
  const groups = preflight()
  console.log(groups)
  if (process.argv[2] !== '--live') return
  const cfg = config()
  assert(
    cfg.enabled &&
      cfg.deepseek &&
      cfg.model === 'deepseek-flash' &&
      cfg.url === 'https://api.deepseek.com/chat/completions',
    '需要配置官方 DeepSeek Flash 接口',
  )
  const git = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    }).trim()
  const version = git('rev-parse', 'HEAD')
  assert(!git('status', '--porcelain', '--', 'research', 'docs/research'), '请先冻结代码和题集')
  const started = new Date().toISOString()
  const dir = fileURLToPath(
    new URL('../artifacts/holdout/' + started.replaceAll(':', '-') + '/', import.meta.url),
  )
  await mkdir(dir, { recursive: true })
  const run = {
    started,
    version,
    model: cfg.model,
    temperature: 0,
    thinking: 'disabled',
    maxTokens: 768,
    groups,
    rows: [],
  }
  console.log(dir)
  let bad = 0
  for (const c of holdout) {
    const r = await runOne(c, cfg)
    run.rows.push(r)
    run.totals = metrics(run.rows)
    await writeFile(join(dir, 'trace.part'), JSON.stringify(run, null, 2))
    await rename(join(dir, 'trace.part'), join(dir, 'trace.json'))
    console.log(
      run.rows.length + '/50',
      r.id,
      r.pass ? '通过' : r.final.tags.join(','),
      r.ms + 'ms',
      r.error || '',
    )
    bad = r.state === 'request' ? bad + 1 : 0
    if (bad >= 3 || ['auth', 'balance', 'limit', 'model'].includes(r.error)) {
      process.exitCode = 1
      break
    }
  }
  console.log(run.totals)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
