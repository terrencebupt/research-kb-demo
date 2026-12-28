import test from 'node:test'
import assert from 'node:assert/strict'
import { cases, score } from '../evaluation.mjs'
import { materialize, settings } from '../model.mjs'
import { facts } from '../data.mjs'
import { evaluateOne, summarize } from '../audit.mjs'
import { report } from '../compare.mjs'

const fixture = settings({ DEEPSEEK_API_KEY: 'test-only' })
const get = (id) => cases.find((c) => c.id === id)
function make(c, list = c.required_facts) {
  return {
    work: c.selected_work,
    action: c.action,
    claims: list.map((fact) => ({ fact, source: facts[fact].id })),
  }
}
const mock = (p) => async () =>
  Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(p) } }],
    usage: { total_tokens: 65 },
  })
test('复现单版掺入旧稿和先报撤回结果，原有必需观点全部匹配也判为失败', async () => {
  for (const [id, list, label] of [
    ['X02', ['pub_p', 'old_cases', 'withdraw'], 'scope'],
    ['B01', ['pre_p', 'withdraw', 'pub_p'], 'order'],
  ]) {
    const c = get(id),
      plan = make(c, list)
    const output = materialize(plan, { question: c.question, work: c.selected_work, remove: [] })
    const scored = score(c, null, output)
    assert.ok(scored.checks.every((x) => !x.error))
    assert.equal(scored.pass, false)
    assert.deepEqual(scored.errors, [label])
    const row = await evaluateOne(c, 'baseline', fixture, mock(plan))
    assert.equal(row.state, 'accepted')
    assert.deepEqual(row.issues, [label])
    assert.equal(row.pass, false)
  }
})
test('校验前保留错引证据，区分跨版、同版错指标、同表错行、漏撤回', async () => {
  const rows = []
  for (const [id, swap, issue] of [
    ['A03', 'A1', 'version'],
    ['A03', 'A3', 'measure'],
    ['B07', 'B2C', 'endpoint'],
    ['B03', null, 'status'],
  ]) {
    const c = get(id),
      p = make(c)
    if (swap) p.claims[0].source = swap
    else p.claims.pop()
    const row = await evaluateOne(c, 'baseline', fixture, mock(p))
    assert.equal(row.state, 'blocked')
    assert.ok(row.issues.includes(issue))
    assert.equal(row.tokens, 65)
    rows.push(row)
  }
  const s = summarize(rows)
  assert.equal(s.wrong, 1)
  assert.equal(s.exposed, 0)
  assert.equal(s.blocked, 4)
  assert.equal(s.request, 0)
})
test('版本选错与观点绑定错分开归因，拒答和连接错误不计成错引', async () => {
  const c = get('X02')
  const wrong = await evaluateOne(c, 'baseline', fixture, mock(make(c, ['pre_p', 'withdraw'])))
  const bad = await evaluateOne(
    c,
    'candidate',
    fixture,
    async () => new Response('', { status: 401 }),
  )
  const invalid = await evaluateOne(c, 'candidate', fixture, async () =>
    Response.json({ choices: [{ message: { content: ' ' } }] }),
  )
  assert.deepEqual(wrong.issues.sort(), ['missing', 'scope'])
  assert.equal(wrong.wrongBindings, 0)
  assert.equal(bad.error, 'auth')
  const totals = summarize([wrong, bad, invalid])
  assert.equal(totals.plans, 1)
  assert.equal(totals.wrong, 1)
  assert.equal(totals.request, 1)
  assert.equal(totals.format, 1)
  const md = report({ started: 'test', model: 'fixture', rows: [wrong, bad] })
  assert.match(md, /评测未跑完/)
  assert.match(md, /配对题有 0 道/)
  assert.doesNotMatch(md, /test-only/)
})
test('双组输入遵守题集隔离、缺版屏蔽和上一问协议，不携带标准答案', async () => {
  const rows = []
  for (const c of cases) {
    const messages = []
    for (const mode of ['baseline', 'candidate']) {
      const row = await evaluateOne(c, mode, fixture, async (url, opts) => {
        const body = JSON.parse(opts.body)
        assert.equal(body.temperature, 0)
        assert.equal(body.model, fixture.model)
        assert.equal(body.thinking.type, 'disabled')
        assert.equal(body.max_tokens, 768)
        assert.doesNotMatch(
          opts.body,
          /required_facts|expected_error|selected_work|base_case|test-only/,
        )
        const input = JSON.parse(body.messages[1].content)
        assert.equal(input.previous, get(c.prior)?.question || '')
        assert.equal(input.question, c.question)
        assert.ok(input.evidence.every((e) => !c.remove?.includes(e.source)))
        messages.push(body.messages)
        return mock(make(c))()
      })
      assert.equal(row.pass, true, c.id)
      rows.push(row)
    }
    assert.notEqual(messages[0][0].content, messages[1][0].content)
    assert.deepEqual(...messages.map((m) => JSON.parse(m[1].content).evidence.map((r) => r.fact)))
  }
  const text = report({ started: 'test', model: 'fixture', rows })
  assert.match(text, /配对题有 20 道/)
  assert.match(text, /两组已跑完/)
})

test('网页评测区分三类失败，连续证据拦截不会触发网络熔断', async () => {
  const { evaluateModel } = await import('../evaluation.mjs')
  let i = 0
  const result = await evaluateModel(
    async () => {
      const c = cases[i++]
      if (i <= 5)
        throw Object.assign(new Error('mock'), {
          code: i <= 3 ? 'evidence' : i === 4 ? 'format' : 'network',
        })
      return materialize(make(c), {
        question: c.question,
        work: c.selected_work,
        remove: c.remove || [],
      })
    },
    new AbortController().signal,
    () => {},
  )
  assert.deepEqual(
    result.normal.slice(0, 5).map((r) => r.output.category),
    ['blocked', 'blocked', 'blocked', 'format', 'request'],
  )
  assert.equal(result.normal.filter((r) => r.pass).length, 15)
})
