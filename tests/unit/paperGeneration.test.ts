import { readFile } from 'node:fs/promises'
import { it, expect, vi } from 'vitest'
import { openPreset, askPreset, presetId } from '../../src/application/researchPreset'
import { consultInteractive } from '../../src/application/presetConsult'
import { consult, traceFor } from '../../src/application/paperQuestions'
import { captureOf } from '../../src/domain/retrievalTrace'
import { complete } from '../../src/domain/generationTrace'
import {
  generationInstruction,
  outlineFor,
  validateDraft,
  type Outline,
} from '../../src/domain/paperGeneration'
import { bench, judge, trialInput } from '../../src/domain/paperBench'
import { textOf } from '../../src/domain/paperQA'
function sample(id = 'B01') {
  const trial = bench.find((x) => x.id === id)!
  const { shelf, q } = trialInput(openPreset(), '公开论文', presetId, trial, false)
  const plan = askPreset(shelf, q)
  return { shelf, trial, plan, q: { ...q, remote: true, generate: true } }
}
function rows(o: Outline, last = false) {
  return o.map(({ id, refs, units }) => ({
    id,
    refs: [...refs],
    text: units.map((u) => (last ? u.at(-1) : u[0])).join(''),
  }))
}
function mock(change?: (values: ReturnType<typeof rows>) => void) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const p = JSON.parse(String(init?.body))
    const receipt = { model: 'fixture', tokens: 57, finish: 'stop' }
    if (!p.mode)
      return Response.json({ ...receipt, order: p.evidence.map((f: { id: string }) => f.id) })
    const paragraphs = rows(p.outline, !change)
    change?.(paragraphs)
    return Response.json({ ...receipt, paragraphs })
  })
}
it('P50 同题同证据区分规则、审核、生成，独立保留原稿与草稿', async () => {
  expect(await readFile('scripts/paper-model.mjs', 'utf8')).toContain(generationInstruction)
  const transport = mock()
  const { plan, q, shelf, trial } = sample()
  const local = await consult(plan, { ...q, remote: false, generate: false }, undefined, transport)
  const other = sample()
  const audit = await consult(other.plan, { ...q, generate: false }, undefined, transport)
  const next = sample()
  const a = await consult(next.plan, q, undefined, transport)
  expect(transport).toHaveBeenCalledTimes(2)
  const [one, two] = transport.mock.calls.map((c) => JSON.parse(String(c[1]?.body)))
  expect(one.evidence).toEqual(two.evidence)
  expect(one.outline).toBeUndefined()
  expect(two.mode).toBe('generate')
  expect(a.delivery?.method).toBe('受约束生成')
  expect(a.delivery?.references).toEqual(local.delivery?.references)
  expect(a.facts).toEqual(audit.facts)
  expect(textOf(a)).not.toBe(textOf(local))
  expect(textOf(a)).toContain('0.112')
  expect(judge(shelf, trial, a, 'public').called).toBe(true)
  expect(a.execution?.request).toMatchObject({ purpose: '受约束生成', tokens: 57 })
  const g = captureOf(a.execution!)!.generation!
  expect(g.composition?.baseline).toBe(textOf(local))
  expect(g.nodes[9]?.fields.指令).toBe(generationInstruction)
  expect(g.nodes[10]?.state).toBe('完成')
  expect(g.final).toBe(textOf(a))
})
it('P50 只修正一次原句唯一缺失的引用，不增加模型调用', async () => {
  const { plan, q } = sample()
  const transport = mock((r) => {
    r.find((p) => p.refs.length === 1)!.refs = []
  })
  const a = await consult(plan, q, undefined, transport)
  expect(captureOf(a.execution!)!.generation!.composition?.repair).toContain('恢复缺失引用')
  expect(transport).toHaveBeenCalledTimes(1)
  const outline = outlineFor(plan),
    bad = rows(outline)
  const single = bad.filter((p) => p.refs.length === 1)
  expect(single.length).toBeGreaterThanOrEqual(2)
  single.slice(0, 2).forEach((p) => (p.refs = []))
  expect(validateDraft(plan, outline, bad).paragraphs).toBeUndefined()
})
it('P50 错数、错版、错绑、遗漏及新增推断都不可交付', () => {
  const { plan } = sample(),
    o = outlineFor(plan)
  for (const bad of ['0.112', '正式版', '撤回']) {
    const r = rows(o)
    expect(
      r.some((p) => p.text.includes(bad)),
      bad,
    ).toBeTruthy()
    r.forEach((p) => {
      p.text = p.text.replace(bad, '')
    })
    expect(validateDraft(plan, o, r).error).toBeTruthy()
  }
  const r = rows(o)
  r[0].refs = ['E99']
  expect(validateDraft(plan, o, r).error).toContain('引用')
  expect(validateDraft(plan, o, r.slice(1)).error).toContain('数量')
})
it('P50 严格失败不交付，交互独立降级，敏感回显不能进入 Trace', async () => {
  const transport = mock((r) => {
    r[0].text += '因此必然有效。secret=do-not-store'
  })
  const { q, plan } = sample(),
    e = traceFor(plan, q)
  await expect(consult(plan, q, undefined, transport, e)).rejects.toThrow('正文')
  const log = captureOf(e)!
  complete(log, e)
  expect(e.error).toBe('UNSUPPORTED_DRAFT')
  expect(e.request?.tokens).toBe(57)
  expect(log.generation?.nodes[10]?.state).toBe('失败')
  expect(log.generation?.final).toBeUndefined()
  expect(JSON.stringify(log.generation)).not.toContain('do-not-store')
  const a = await consultInteractive(sample().plan, q, undefined, transport)
  expect(a.model).toBe('本地降级')
  expect(textOf(a)).toBe(textOf(plan))
  expect(captureOf(a.execution!)!.generation!.nodes[11]?.state).toBe('降级')
  expect(transport).toHaveBeenCalledTimes(2)
})
it('P50 已取消或缺少证据时零请求', async () => {
  const { q, plan } = sample(),
    transport = mock()
  await expect(consult(plan, q, AbortSignal.abort(), transport)).rejects.toThrow()
  const a = await consult({ ...plan, facts: [], delivery: undefined }, q, undefined, transport)
  expect(a.execution?.request).toBeUndefined()
  expect(transport).not.toHaveBeenCalled()
})
