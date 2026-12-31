import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { paperModel } from '../../scripts/paper-model.mjs'

// A process-local fixture with no outbound transport or active listener.
async function request(content, extra = {}, finish_reason, inspect = () => {}) {
  const host = '127.0.0.1:4567'
  const req = Object.assign(
    Readable.from([
      Buffer.from(
        JSON.stringify({
          question: 'demo',
          ...extra,
          evidence: [{ id: 'E1', version: 'v1', fact: 'demo', quote: 'excerpt' }],
        }),
      ),
    ]),
    {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1', localPort: 4567 },
      headers: {
        host,
        origin: 'http://' + host,
        'x-paper-client': '1',
        'content-type': 'application/json',
      },
    },
  )
  let status, reply
  const res = {
    on() {},
    writeHead(s) {
      status = s
    },
    end(json) {
      reply = JSON.parse(json)
    },
  }
  const env = {
    DEEPSEEK_API_KEY: 'local-test-only',
    RESEARCH_API_BASE_URL: 'https://api.deepseek.com',
    RESEARCH_MODEL: 'fixture',
  }
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  try {
    Object.assign(process.env, env)
    await paperModel(req, res, async (_, options) => {
      inspect(JSON.parse(options.body))
      return Response.json({
        usage: { total_tokens: 17 },
        choices: [{ finish_reason, message: { content } }],
      })
    })
  } finally {
    for (const [key, value] of Object.entries(before))
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
  }
  assert.doesNotMatch(JSON.stringify(reply), /local-test-only|private-text|excerpt/)
  return { status, reply }
}
test('代理只返回白名单字段，格式异常和非法编号保留用量', async () => {
  const good = await request(JSON.stringify({ order: ['E1'], focus: 'private-text' }))
  assert.deepEqual(good, {
    status: 200,
    reply: { model: 'fixture', order: ['E1'], tokens: 17, focus: 'facts' },
  })
  const bad = await request(JSON.stringify({ order: ['E999'] }))
  assert.deepEqual(bad, {
    status: 502,
    reply: { model: 'fixture', error: 'evidence', order: ['E999'], tokens: 17 },
  })
  const text = await request(JSON.stringify({ order: ['private-text'] }))
  assert.equal(text.reply.order, undefined)
  assert.deepEqual(await request('private-text'), {
    status: 502,
    reply: { error: 'format', model: 'fixture', tokens: 17 },
  })
})
test('受约束生成使用独立指令，拦截外部引用、截断与异常段落，剔除额外字段', async () => {
  const p = { id: 'C1', refs: ['E1'], text: 'demo' }
  const input = {
    mode: 'generate',
    outline: [
      {
        id: p.id,
        purpose: '结论',
        scope: 'v1',
        refs: p.refs,
        units: [['demo']],
        extra: 'private-text',
      },
    ],
  }
  const content = JSON.stringify({
    paragraphs: [{ ...p, hidden: 'private-text' }],
    extra: 'private-text',
  })
  let payload
  const ok = await request(content, input, 'stop', (x) => {
    payload = x
  })
  assert.equal(payload.max_tokens, 2048)
  assert.match(payload.messages[0].content, /科研回答撰稿人/)
  assert.doesNotMatch(payload.messages[1].content, /private-text/)
  assert.deepEqual(ok.reply, { model: 'fixture', tokens: 17, finish: 'stop', paragraphs: [p] })
  assert.equal((await request(content, input, 'length')).status, 502)
  assert.equal((await request('{}', input, 'stop')).status, 502)
  input.outline[0].refs = ['E2']
  assert.equal((await request(content, input, 'stop')).status, 400)
  assert.equal((await request(content, { mode: 'free' }, 'stop')).status, 400)
})
