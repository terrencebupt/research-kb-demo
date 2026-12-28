import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createResearchServer } from '../server.mjs'
import { settings, infer, materialize } from '../model.mjs'
import { execute, cases, evaluateModel, score } from '../evaluation.mjs'
import { facts } from '../data.mjs'
const question = cases[0].question
const input = { work: 'A', question, remove: [] }
const plan = (work, action, ...list) => ({
  work,
  action,
  claims: list.map((fact) => ({ fact, source: facts[fact].id })),
})
const normal = () => plan('A', 'current', 'pub_hr', 'pub_rd', 'pre_ard')
const fixture = settings({
  RESEARCH_API_BASE_URL: 'http://127.0.0.1:8000/v1',
  RESEARCH_MODEL: 'fixture',
})
const wire = (obj) => Response.json({ choices: [{ message: { content: JSON.stringify(obj) } }] })
async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}
function post(origin, body = input, from = origin) {
  return fetch(origin + '/api/ask', {
    method: 'POST',
    headers: { origin: from, 'Content-Type': 'application/json', 'X-Research-Client': '1' },
    body: JSON.stringify(body),
  })
}
test('本地策略通过 20 题，6 处篡改均命中预期错误', () => {
  const { normal, bad } = execute()
  assert.equal(normal.length, 20)
  assert.equal(bad.length, 6)
  for (const row of [...normal, ...bad]) assert.ok(row.pass, row.id + ' ' + row.errors.join())
})
test('金标准的每组观点均能被证据校验器还原（仅验证契约）', () => {
  for (const c of cases) {
    const out = materialize(plan(c.selected_work, c.action, ...c.required_facts), {
      question: c.question,
      remove: c.remove || [],
    })
    assert.equal(score(c, null, out).pass, true, c.id)
  }
})
test('两个官方地址只读取对应的供应商密钥，远程明文连接被拒绝', () => {
  const keys = { DEEPSEEK_API_KEY: 'test-deep', OPENAI_API_KEY: 'test-open' }
  assert.equal(settings(keys).apiKey, 'test-deep')
  assert.equal(
    settings({ OPENAI_API_KEY: keys.OPENAI_API_KEY }).url,
    'https://api.openai.com/v1/chat/completions',
  )
  assert.equal(
    settings({ ...keys, RESEARCH_API_BASE_URL: 'https://other.invalid', RESEARCH_MODEL: 'm' })
      .enabled,
    false,
  )
  assert.throws(() => settings({ RESEARCH_API_BASE_URL: 'http://other.invalid' }), /config/)
})
test('未配置时不发起推理，输入参数在网络调用前校验', async () => {
  let calls = 0
  const transport = () => {
    calls++
  }
  await assert.rejects(infer(input, settings({}), { transport }), /unconfigured/)
  for (const bad of [
    { question: ' ' },
    { work: 'C' },
    { remove: ['bad'] },
    { question: 'x'.repeat(501) },
  ])
    await assert.rejects(infer({ ...input, ...bad }, fixture, { transport }), /input/)
  assert.equal(calls, 0)
})
test('跨版、跨论文、漏撤回、重复与缺失的证据均被拦截', () => {
  assert.throws(() => materialize(plan('B', 'specific', 'pub_p'), input), /evidence/)
  assert.throws(() => materialize(plan('A', 'history', 'pre_ard', 'pub_hr'), input), /evidence/)
  const swap = normal()
  swap.claims[0].source = 'A1'
  for (const p of [
    swap,
    plan('A', 'specific', 'pub_p'),
    plan('B', 'history', 'pre_p'),
    plan('A', 'specific', 'pre_n', 'pre_n'),
    plan('A', 'current', 'pub_hr'),
    plan('B', 'status', 'pub_p'),
  ])
    assert.throws(
      () => materialize(p, { ...input, question: '这个研究', work: p.work }),
      /evidence/,
    )
  assert.throws(() => materialize(normal(), { ...input, remove: ['A1'] }), /evidence/)
})
test('服务端到兼容接口的 HTTP 往返，拒绝跨站请求和读取配置文件', async (t) => {
  let sent
  const base = await listen(
    t,
    createServer(async (req, res) => {
      let buf = ''
      req.setEncoding('utf8')
      for await (const data of req) buf += data
      sent = { url: req.url, auth: req.headers.authorization, body: JSON.parse(buf) }
      const payload = normal()
      Object.assign(payload.claims[0], { text: 'fake text', value: 11, dest: 'A1' })
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(payload) } }],
          usage: { total_tokens: 77 },
        }),
      )
    }),
  )
  const cfg = settings({
    RESEARCH_API_BASE_URL: base + '/v1/',
    RESEARCH_API_KEY: 'fixture-secret',
    RESEARCH_MODEL: 'fake-model',
  })
  const app = await listen(t, createResearchServer({ settings: () => cfg }))
  const status = await (await fetch(app + '/api/status')).json()
  assert.deepEqual(status, { enabled: true, model: cfg.model, hostname: cfg.hostname })
  assert.equal((await fetch(app + '/.env.research.local')).status, 404)
  assert.equal((await post(app, input, 'https://other.invalid')).status, 403)
  assert.equal((await post(app, { question: '', work: 'A' })).status, 400)
  assert.equal(sent, undefined)
  const out = await (await post(app)).json()
  assert.equal(sent.url, '/v1/chat/completions')
  assert.equal(sent.auth, 'Bearer fixture-secret')
  assert.equal(sent.body.model, cfg.model)
  assert.equal(JSON.parse(sent.body.messages[1].content).question, question)
  assert.doesNotMatch(JSON.stringify(sent.body), /required_facts|expected_error|base_case/)
  assert.doesNotMatch(JSON.stringify(out), /fixture-secret|fake text/)
  assert.equal(out.tokens, 77)
  assert.equal(out.mode, 'model')
  assert.equal(out.claims[0].dest, 'A2')
  assert.equal(score(cases[0], null, out).pass, true)
})
test('缺版时从请求中排除屏蔽的证据，保留上一问题', async () => {
  const out = await infer({ ...input, remove: ['A1'], previous: '上轮问题' }, fixture, {
    transport: async (_, opts) => {
      const data = JSON.parse(JSON.parse(opts.body).messages[1].content)
      assert.equal(data.previous, '上轮问题')
      assert.ok(!data.evidence.some((r) => r.source === 'A1'))
      return wire(plan('A', 'partial', 'pub_hr', 'pub_rd'))
    },
  })
  assert.equal(out.difference, 'unknown')
})
test('上游错误仅返回有限的错误码', async () => {
  for (const [code, reason] of [
    [401, /auth/],
    [429, /limit/],
    [500, /provider/],
  ])
    await assert.rejects(
      infer(input, fixture, { transport: async () => new Response('private', { status: code }) }),
      reason,
    )
  await assert.rejects(
    infer(input, fixture, { transport: async () => Response.json({ choices: [] }) }),
    /format/,
  )
  await assert.rejects(infer(input, fixture, { transport: async () => wire({}) }), /evidence/)
})
test('模型评测失败不替换为规则答案，三次连续失败中止', async () => {
  let count = 0
  await assert.rejects(
    evaluateModel(
      async () => {
        throw Error('test')
      },
      new AbortController().signal,
      (n) => (count = n),
    ),
    /连续 3 次/,
  )
  assert.equal(count, 3)
})
test('单次失败计入未通过，模型结果与本地故障注入分开计数', async () => {
  let i = 0
  const res = await evaluateModel(
    async () => {
      const c = cases[i++]
      if (i === 2) throw Error('test')
      return materialize(plan(c.selected_work, c.action, ...c.required_facts), {
        question: c.question,
        remove: c.remove || [],
      })
    },
    new AbortController().signal,
    () => {},
  )
  assert.equal(res.normal.filter((r) => r.pass).length, 19)
  assert.equal(res.normal[1].output.failure, true)
  assert.equal(res.bad.length, 6)
})
