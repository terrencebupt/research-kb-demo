import test from 'node:test'
import assert from 'node:assert/strict'
import { preflight, grade, metrics, runOne } from '../blind.mjs'
import { facts } from '../data.mjs'
import { settings } from '../model.mjs'
import cases from '../../docs/research/blind-50.json' with { type: 'json' }
test('留出题互异且与回归题去重，分组和标注自洽', () => {
  assert.deepEqual(preflight(), { V: 10, C: 10, S: 8, T: 8, F: 8, D: 6 })
  for (const c of cases) {
    const out = {
      action: c.action,
      work: c.study,
      message: '测试',
      difference: c.difference,
      claims: c.required.map((k) => ({ ...facts[k], dest: facts[k].id })),
    }
    const plan = {
      action: c.action,
      claims: c.required.map((k) => ({ fact: k, source: facts[k].id })),
    }
    assert.equal(grade(c, plan, out).pass, true, c.id)
  }
})
test('留出评分区分绑定错、越版和被拦截', () => {
  const c = cases[0]
  const p = { action: c.action, claims: [{ fact: 'pre_n', source: 'A2' }] }
  const r = grade(c, p, null, 'evidence')
  assert.deepEqual(r.final.tags, ['blocked'])
  assert.equal(metrics([r]).rawBinding, 1)
  assert.equal(metrics([r]).binding, 0)
  assert.equal(metrics([r]).cited, 0)
  const s = grade(
    c,
    { action: 'specific', claims: [{ fact: 'pub_n', source: 'A2' }] },
    null,
    'evidence',
  )
  assert.equal(metrics([s]).rawScope, 1)
  assert.equal(metrics([s]).rawBinding, 0)
})
test('提交给模型的参数排除标签与测试标识', async () => {
  let payload
  const c = {
    id: 'ZZZ',
    selected: 'A',
    study: 'A',
    question: '试问',
    previous: '',
    remove: [],
    required: [],
    optional: [],
    difference: 'unknown',
    action: 'insufficient',
  }
  await runOne(c, settings({ DEEPSEEK_API_KEY: 'dummy' }), async (_, opts) => {
    payload = opts.body
    return new Response('', { status: 503 })
  })
  assert.doesNotMatch(payload, /ZZZ|optional|required|expected|test_label/)
})
