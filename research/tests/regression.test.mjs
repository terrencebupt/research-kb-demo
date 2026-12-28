import test from 'node:test'
import assert from 'node:assert/strict'
import { cases } from '../evaluation.mjs'
import fifty from '../../docs/research/blind-50.json' with { type: 'json' }
import { scopeFor } from '../scope.mjs'
import { facts } from '../data.mjs'
import { resolveGuided, validateInput } from '../model.mjs'
const query = (question, work = 'B', remove = [], previous = '') =>
  validateInput({ question, work, remove, previous })
const keys = (x) =>
  scopeFor(x)
    .eligible.map((r) => r.key)
    .sort()
const history = (...list) => ({
  work: 'B',
  action: 'history',
  claims: list.map((fact) => ({ fact, source: facts[fact].id })),
})
test('70题均保留全部必需候选，屏蔽的证据不会因补齐重新出现', () => {
  for (const c of [...cases, ...fifty]) {
    const input = query(
      c.question,
      'selected' in c ? c.selected : c.selected_work,
      c.remove,
      c.previous ?? cases.find((p) => p.id === c.prior)?.question,
    )
    const pool = keys(input)
    for (const k of c.required ?? c.required_facts) assert.ok(pool.includes(k), c.id + ' ' + k)
    for (const k of pool) assert.ok(!input.remove.includes(facts[k].id))
  }
})
test('双版证据可修正动作，来源错误、越界或重复均拦截', () => {
  const x = query('首稿和见刊版的肺炎P值分别如何？')
  const p = history('pre_p', 'pub_p', 'withdraw')
  const out = resolveGuided(p, x)
  assert.equal(out.action, 'compare')
  assert.equal(out.actionRepaired, true)
  assert.equal(out.difference, 'significance')
  assert.throws(() => resolveGuided(p, query('仅看旧稿的肺炎 P 值')), /evidence/)
  assert.throws(() => resolveGuided(history('pre_p', 'pre_p'), x), /evidence/)
  p.claims[0].source = 'B2'
  assert.throws(() => resolveGuided(p, x), /evidence/)
})
test('同版本多指标与来源缺失分开处理', () => {
  const q = '只看发表版的风险比和绝对风险差'
  assert.deepEqual(keys(query(q, 'A')), ['pub_hr', 'pub_rd'])
  const partial = scopeFor(query(q, 'A', ['A3']))
  assert.equal(partial.policy, 'partial')
  assert.deepEqual(partial.gaps, [{ edition: 'journal', metric: 'RD' }])
  assert.deepEqual(keys(query('只看发表版CRP，不要肺炎')), ['new_crp'])
  assert.deepEqual(keys(query('only the published hazard ratio, not the withdrawn draft', 'A')), [
    'pub_hr',
  ])
})
test('撤回提醒为附加任务，缺失声明不能放行旧稿', () => {
  const x = query('那旧稿呢？请一并提示撤稿状态。', 'B', [], '期刊稿肺炎 P 值是多少')
  assert.deepEqual(keys(x), ['pre_p', 'withdraw'])
  assert.equal(scopeFor(x).policy, 'followup')
  assert.equal(scopeFor({ ...x, remove: ['B3'] }).policy, 'insufficient')
  assert.equal(scopeFor(query('这份论文撤回了吗？')).policy, 'status')
  const out = resolveGuided(
    { work: 'B', action: 'status', claims: [] },
    query('撤回公告披露的检验方法叫什么？'),
  )
  assert.equal(out.action, 'insufficient')
  assert.match(out.message, /没有写明/)
})
test('指定位置缺失不能用对侧事实代替', () => {
  const x = query('HR 0.53 的脚注标为初稿 Table 2 对吗？', 'A', ['A1'])
  assert.equal(scopeFor(x).policy, 'insufficient')
})

test('附问旧稿状态不扩大正式版数值范围，状态声明不能代替主指标', () => {
  const x = query('请只列出正式版肺炎P值，顺带说明旧稿是否撤回。')
  assert.deepEqual(keys(x), ['pub_p', 'withdraw'])
  const out = resolveGuided({ ...history('pub_p'), action: 'specific' }, x)
  assert.deepEqual(
    out.claims.map((c) => c.id),
    ['B2', 'B3'],
  )
  assert.throws(() => resolveGuided(history('pre_p'), x), /evidence/)
  const y = query('仅列旧稿的肺炎 P 值，并告诉我撤回声明是否给出检验名称。')
  const res = resolveGuided(history('pre_p'), y)
  assert.deepEqual(
    res.claims.map((c) => c.id),
    ['B1', 'B3'],
  )
  assert.match(res.message, /未写明/)
})
test('分句明确指向不同版本及指标时不做全组合，识别否定', () => {
  const x = query('先列旧稿 CRP 再列正式版肺炎 P，不用交叉对比。')
  assert.deepEqual(keys(x), ['old_crp', 'pub_p', 'withdraw'])
  const res = resolveGuided(history('old_crp', 'withdraw'), x)
  assert.equal(res.difference, 'none')
  assert.deepEqual(
    res.claims.map((c) => c.id),
    ['B1C', 'B3', 'B2'],
  )
  assert.deepEqual(keys(query('只抄正式版图2B与图3，不用预印本。', 'A')), ['pub_hr', 'pub_rd'])
})
