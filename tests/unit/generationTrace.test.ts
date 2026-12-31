import { readFile } from 'node:fs/promises'
import { it, expect, vi } from 'vitest'
import { openPreset, askPreset, presetId } from '../../src/application/researchPreset'
import { consultInteractive } from '../../src/application/presetConsult'
import { consult, traceFor } from '../../src/application/paperQuestions'
import { captureOf } from '../../src/domain/retrievalTrace'
import { auditInstruction, complete } from '../../src/domain/generationTrace'
import { assertions, bindClaims } from '../../src/domain/scoreTrace'
import { bench, judge, trialInput } from '../../src/domain/paperBench'
import { verify, verifyRow } from '../../src/domain/paperVerification'
import { textOf } from '../../src/domain/paperQA'
import { scoreCase, type Output } from '../../src/domain/evaluations'
function sample(id = 'B01') {
  const trial = bench.find((x) => x.id === id)!
  const { shelf, q } = trialInput(openPreset(), '公开论文', presetId, trial, false)
  const plan = askPreset(shelf, q)
  return { shelf, trial, plan, q: { ...q, remote: true } }
}
it('P44 审核指令与实际服务端配置一致', async () => {
  const script = await readFile('scripts/paper-model.mjs', 'utf8')
  expect(script).toContain(auditInstruction)
  expect(script).toContain('temperature: 0')
  expect(script).toContain('max_tokens: 512')
})
it('P44 严格超时没有交付或用量，交互降级保留原始审核失败，使用规则正文', async () => {
  const transport = vi.fn(async () => {
    throw new DOMException('private', 'TimeoutError')
  })
  const { q, plan } = sample()
  const e = traceFor(plan, q)
  await expect(consult(plan, q, undefined, transport, e)).rejects.toThrow('超时')
  const log = captureOf(e)!
  complete(log, e)
  expect(log.generation?.nodes[10]).toMatchObject({ state: '失败', reason: 'TIMEOUT' })
  expect(log.generation?.nodes[10]?.fields.实际用量).toBeUndefined()
  expect(log.generation?.nodes[11]?.state).toBe('拦截')
  expect(log.generation?.final).toBeUndefined()
  const other = sample()
  const a = await consultInteractive(other.plan, other.q, undefined, transport)
  const g = captureOf(a.execution!)!.generation!
  expect(g.nodes[10]?.state).toBe('失败')
  expect(g.nodes[11]?.state).toBe('降级')
  expect(g.final).toBe(textOf(a))
  expect(JSON.stringify(g)).not.toContain('private')
  expect(transport).toHaveBeenCalledTimes(2)
})
it('P44 违规证据编号保留以诊断，任意服务字段和无效模型名均排除', async () => {
  const { q, plan } = sample()
  const res = await consultInteractive(plan, q, undefined, async () =>
    Response.json(
      {
        error: 'evidence',
        order: ['E999'],
        model: 'sk-private',
        details: 'not-for-trace',
        tokens: 5,
      },
      { status: 502 },
    ),
  )
  const log = captureOf(res.execution!)!
  expect(JSON.stringify(log.generation)).not.toMatch(/sk-private|not-for-trace/)
  expect(log.generation?.reviewOrder).toEqual(['E999'])
  expect(log.generation?.nodes[10]?.state).toBe('失败')
})
it('P44 没有完整候选快照时不从观点或链接反推命中，筛选与送达独立判定', () => {
  const { trial, shelf, plan, q } = sample()
  const trace = traceFor(plan, q)
  const log = captureOf(trace)!
  const paper = verifyRow(shelf, trial, judge(shelf, trial, plan, 'public'))
  const out: Output = {
    text: textOf(plan),
    trace,
    sources: plan.facts.map((x) => x.source),
    paper,
    retrieved: ['cannot-prove-recall'],
  }
  const c = { id: trial.id, trial, question: q.question, expected: '', evidence: '' }
  const checks = scoreCase(c, out, ['检索', '回答', '引用'])
  const bindings = bindClaims(plan, paper.verification!, log, out.sources)
  const run = (basis?: Parameters<typeof assertions>[5]) =>
    assertions(c, out, ['检索'], checks, 'P6.1', basis, bindings, shelf)
  expect(run().metrics[0]).toMatchObject({ total: 0, hit: 0, unknown: 3 })
  expect(run({ ...log, truncated: '部分记录缺失' }).metrics[0].unknown).toBe(3)
  const snap = log.freeze(trace)
  snap.nodes[7].output = snap.nodes[7].output.slice(1)
  expect(run(snap).metrics.map((x) => x.hit)).toEqual([3, 3, 2, 3, 3])
})
it('P44 正文不变，换为同页 CRP 后，声明仍属于肺炎而实际引用判错', () => {
  const { trial, shelf, plan } = sample('B07')
  const p = plan.facts.find((f) => f.endpoint?.toLowerCase().includes('pneumonia'))!
  const crp = plan.facts.find((f) => f.endpoint?.toLowerCase().includes('crp'))!
  const before = textOf(plan)
  p.source = structuredClone(crp.source)
  const b = bindClaims(
    plan,
    verify(shelf, trial, plan),
    captureOf(plan),
    plan.facts.map((f) => f.source),
  ).find((x) => x.claim === p.id)!
  expect(textOf(plan)).toBe(before)
  expect(b.error).toBe('错终点或表格行')
  expect(b.support).toBe(true)
  expect(b.link).toBe(false)
})

it.each([
  [true, false, '后处理后出现异常'],
  [false, true, '交付前已纠正'],
  [false, false, '仍未拦截'],
] as const)('P44 原稿 %s 与交付 %s 的正文校验结果分开', async (before, after, label) => {
  const { rawRules, postProcess, tick } = await import('../../src/domain/generationTrace')
  const { plan } = sample()
  const log = captureOf(plan)!
  const damaged = structuredClone(plan)
  const p = damaged.delivery!.paragraphs.find((x) => x.citations.length)!
  p.text += ' P 0.998'
  const a = before ? plan : damaged,
    b = after ? plan : damaged
  rawRules(
    log,
    tick(),
    textOf(a),
    a.facts.map((x) => x.id),
    a,
  )
  postProcess(
    log,
    tick(),
    textOf(b),
    b.facts.map((x) => x.source),
    b,
  )
  expect(log.generation!.nodes[11]?.fields.前后校验).toContain(label)
})
