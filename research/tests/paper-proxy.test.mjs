import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { paperModel } from '../../scripts/paper-model.mjs'

// A process-local fixture with no outbound transport or active listener.
async function request(content) {
  const host = '127.0.0.1:4567'
  const req = Object.assign(
    Readable.from([
      Buffer.from(
        JSON.stringify({
          question: 'demo',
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
    await paperModel(req, res, async () =>
      Response.json({ usage: { total_tokens: 17 }, choices: [{ message: { content } }] }),
    )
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
