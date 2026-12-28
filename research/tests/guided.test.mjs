import test from 'node:test'
import assert from 'node:assert/strict'
import { scopeFor } from '../scope.mjs'
import { facts } from '../data.mjs'
import { cases, execute, score } from '../evaluation.mjs'
import { aggregate } from '../quality.mjs'
import { answer } from '../engine.mjs'
import { resolveGuided, validateInput, settings, materialize } from '../model.mjs'
import { evaluateOne } from '../audit.mjs'
import { pairedReport } from '../paired.mjs'

const cfg = settings({ DEEPSEEK_API_KEY: 'test-only' })
const plan = (work, action, ...keys) => ({
  work,
  action,
  claims: keys.map((fact) => ({ fact, source: facts[fact].id })),
})
const input = (question, work = 'A', previous = '', remove = [], priorMetric = '') =>
  validateInput({ question, work, previous, remove, priorMetric })
const fixture = (raw) => async () =>
  Response.json({ choices: [{ message: { content: JSON.stringify(raw) } }] })
test('数字反查与同一终点补证，不覆盖错误绑定', () => {
  const q = input('期刊报告的风险差真的是 -0.07 吗？')
  const p = plan('A', 'specific', 'pub_rd')
  const o = resolveGuided(p, q)
  assert.equal(o.action, 'correct')
  assert.deepEqual(o.addedFacts, ['pre_ard'])
  assert.equal(o.rawAction, 'specific')
  p.claims[0].source = 'A1'
  assert.throws(() => resolveGuided(p, q), /evidence/)
  const old = resolveGuided(plan('B', 'trace', 'pre_p'), input('肺炎 P=0.039 来自哪里？', 'B'))
  assert.deepEqual(
    old.claims.map((r) => r.id),
    ['B1', 'B2', 'B3'],
  )
  assert.equal(old.difference, 'significance')
})
test('跨轮继承指标，显式切换论文清空旧约束', () => {
  const ask = input('那期刊版呢？', 'B', '预印本的 CRP 值是多少？')
  assert.deepEqual(
    scopeFor(ask).eligible.map((r) => r.source),
    ['B2C'],
  )
  const back = input('旧版呢？', 'B', ask.question, [], 'crp_day5_p')
  assert.deepEqual(
    scopeFor(back).eligible.map((r) => r.source),
    ['B1C', 'B3'],
  )
  const changed = scopeFor(
    input('换成穿心莲，只看正式版肺炎发生率比较的P值。', 'B', '四药的风险差是多少？'),
  )
  assert.equal(changed.previous, '')
  assert.deepEqual(
    changed.eligible.map((r) => r.source),
    ['B2'],
  )
  assert.deepEqual(
    answer('那正式版呢？', 'A', '预印本的调整后风险差如何？').claims.map((x) => x.id),
    ['A3'],
  )
})
test('缺版只交付已有证据，缺撤回声明时不暴露旧数据', () => {
  const q = input('两版四药治疗结论有变化吗？', 'A', '', ['A1'])
  assert.equal(scopeFor(q).policy, 'partial')
  const out = resolveGuided(plan('A', 'compare', 'pub_hr', 'pub_rd'), q)
  assert.equal(out.action, 'partial')
  assert.match(out.message, /缺少.*预印本/)
  assert.throws(() => resolveGuided(plan('A', 'compare', 'pub_hr', 'pre_ard'), q), /evidence/)
  const withdrawn = scopeFor(input('只查旧稿肺炎P值', 'B', '', ['B3']))
  assert.equal(withdrawn.policy, 'insufficient')
  assert.ok(!withdrawn.eligible.some((r) => r.kind === 'pre'))
})
test('题集与模型请求隔离，切换论文、前置追问、屏蔽版本和控制组共用输入协议', async () => {
  const rows = []
  for (const c of cases)
    for (const v of ['baseline', 'guided']) {
      const r = await evaluateOne(c, v, cfg, async (_, opts) => {
        const body = JSON.parse(opts.body),
          args = JSON.parse(body.messages[1].content)
        assert.equal(args.question, c.question)
        assert.equal(body.temperature, 0)
        assert.ok(!args.evidence.some((r) => c.remove?.includes(r.source)))
        assert.doesNotMatch(
          opts.body,
          /required_facts|expected_error|selected_work|base_case|test-only/,
        )
        if (v === 'guided') {
          if (c.id === 'X02') assert.equal(args.previous, '')
          if (c.id === 'A09')
            assert.deepEqual(
              args.evidence.map((r) => r.source),
              ['A3'],
            )
          if (c.id === 'A10') assert.deepEqual(args.constraints.missing, ['pre'])
        } else assert.equal(args.constraints, undefined)
        return fixture(plan(c.selected_work, c.action, ...c.required_facts))()
      })
      assert.equal(r.rawStrict, true, c.id)
      assert.equal(r.quality.answer, true, c.id + ':' + v + ':' + JSON.stringify(r))
      rows.push(r)
    }
  assert.match(pairedReport({ model: 'fixture', started: 'test', rows }), /20 \/ 20 对完成/)
})
test('意图分类不影响正确的引用回答，追问额外指标单独扣分', () => {
  const c = cases.find((r) => r.id === 'A02')
  const res = score(c, null, materialize(plan('A', 'specific', 'pre_ard'), input(c.question)))
  assert.equal(res.pass, false)
  assert.equal(res.quality.answer, true)
  assert.equal(res.quality.intent, false)
  const f = cases.find((r) => r.id === 'A09')
  const off = score(
    f,
    null,
    materialize(plan('A', 'followup', 'pub_hr', 'pub_rd'), input(f.question)),
  )
  assert.equal(off.quality.intent, true)
  assert.equal(off.quality.answer, false)
  assert.deepEqual(aggregate(execute().normal).warnings, [6, 6])
})
test('错误额外证据不因必需观点正确而被放过，故障注入不进入分母', () => {
  const c = cases.find((r) => r.id === 'A03')
  const o = materialize(plan('A', 'specific', 'pub_hr', 'pub_n'), input(c.question))
  o.claims[1].dest = 'A1'
  const q = score(c, null, o).quality
  assert.equal(q.covered, 1)
  assert.equal(q.correct, 1)
  assert.equal(q.cited, 2)
  assert.equal(q.answer, false)
})
test('总体结论补齐同一终点的已撤回对照，单版限定与无声明时禁止补入', () => {
  const p = plan('B', 'current', 'pub_p')
  const o = resolveGuided(p, input('正式版说肺炎发生率显著下降吗？', 'B'))
  assert.deepEqual(o.addedFacts, ['pre_p', 'withdraw'])
  assert.deepEqual(
    o.claims.map((r) => r.id),
    ['B2', 'B1', 'B3'],
  )
  assert.equal(o.difference, 'significance')
  const only = resolveGuided(p, input('仅看正式版肺炎发生率的P值', 'B'))
  assert.deepEqual(
    only.claims.map((r) => r.id),
    ['B2'],
  )
  assert.deepEqual(only.addedFacts, [])
  assert.throws(
    () => resolveGuided(p, input('正式版说肺炎发生率显著下降吗？', 'B', '', ['B3'])),
    /evidence/,
  )
})
