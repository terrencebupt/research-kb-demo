import { expect, it, vi } from 'vitest'
import { seed } from '../../src/domain/model'
import { prepareDirectory } from '../../src/domain/directory'
import { agents } from '../../src/domain/agents'
import { presetAgentId as id, presetId as library } from '../../src/domain/paperSources'
import { applyAgent, ensurePaperAgent } from '../../src/application/agents'
import { agentView } from '../../src/application/agentAnswers'
import { operationView } from '../../src/application/operations'
import { calls, detailSheet, normalize } from '../../src/domain/consumption'
import { matching } from '../../src/domain/operations'
import { ticketAnswer } from '../../src/application/paperTracking'
import { createTicket, diagnose } from '../../src/domain/paperAudit'
import { consult, saveQuestion, traceFor, type Ask } from '../../src/application/paperQuestions'
import { consultInteractive } from '../../src/application/presetConsult'
import { askPreset, openPreset } from '../../src/application/researchPreset'
import { modelState } from '../../src/domain/paperExecution'
import { invalidateFiles, personal } from '../../src/domain/personal'
const input: Ask = {
  question: '穿心莲提取物能显著降低肺炎发生率吗？',
  library,
  remote: true,
  agent: { id, thread: 'p19', version: 1, channel: '站内', parent: '' },
}
const shelf = openPreset(),
  plan = askPreset(shelf, input)
function setup() {
  const m = seed()
  prepareDirectory(m)
  ensurePaperAgent(m, 'a')
  const ctx = {
    role: 'a' as const,
    epoch: m.epoch,
    session: m.sessions.a.revision,
    generation: m.directory!.changes.a,
  }
  const app = agents(m).find((a) => a.id === id)!
  return { m, app, ctx }
}
const mock = () =>
  Response.json({ order: ['E2'], tokens: 31, model: 'fixture', text: 'sk-do-not-log' })
it('五个入口关联同一执行，刷新与回看不发起请求，撤权后明细、消费、领取及回放同步失效', async () => {
  const { m, app, ctx } = setup()
  const transport = vi.fn(async () => mock())
  const a = await consultInteractive(plan, input, undefined, transport)
  saveQuestion(m, 'a', input, a)
  const t = app.turns[0]
  applyAgent(m, 'a', {
    op: 'rate',
    id,
    turn: t.id,
    positive: true,
    revision: 0,
    note: '',
    categories: [],
  })
  const e = a.execution!
  expect(e).toMatchObject({
    answerId: t.answerId,
    selected: ['E2'],
    restored: ['E1', 'E3'],
    final: ['E1', 'E2', 'E3'],
    origin: '正式',
    state: '完成',
  })
  const question = input.question
  const sample = { question, answer: a }
  const ticket = createTicket(
    sample,
    '跨版错引',
    '版本绑定',
    '核对',
    diagnose(shelf, sample, '跨版错引'),
  )
  const copy = structuredClone(m)
  prepareDirectory(copy)
  expect(agentView(copy, 'a').find((v) => v.id === id)!.turns[0].paper?.execution).toEqual(e)
  const rows = operationView(copy, 'a').rows
  for (const page of ['P09', 'P10']) {
    const found = matching(rows, page, { term: t.answerId! })
    expect(found).toHaveLength(1)
    expect(found[0].execution).toEqual(e)
  }
  expect(operationView(copy, 'a', '统计样例').rows.every((v) => !v.execution)).toBe(true)
  const usage = calls(copy, 'a', '本地记录').rows
  expect(usage).toHaveLength(1)
  expect(usage[0]).toMatchObject({
    executionId: e.id,
    id: e.request!.id,
    message: e.answerId,
    origin: '正式',
  })
  expect(JSON.stringify(usage)).not.toContain('sk-do-not-log')
  expect(ticketAnswer(copy, ctx, ticket)).toEqual(a)
  expect(() => ticketAnswer(copy, ctx, { ...ticket, executionId: undefined })).toThrow('无法回放')
  expect(() => ticketAnswer(copy, ctx, { ...ticket, answerId: 'wrong' })).toThrow('不可访问')
  expect(transport).toHaveBeenCalledOnce()
  const job = {
    id: 'proof',
    source: { kind: 'report' as const, answers: [e.answerId!] },
    apps: [[id, 4] as [string, number]],
    resources: [] as [string, number][],
    created: Date.now(),
    expires: Date.now() + 60000,
    module: '运营明细',
    name: '导出',
    range: '1',
    revision: 1,
    body: new Blob(['demo']),
    invalid: false,
  }
  personal(m, 'a').files.push(job)
  invalidateFiles(m)
  expect(job.invalid).toBe(false)
  app.versions[0].config.rag = false
  invalidateFiles(m)
  expect(job.invalid).toBe(true)
  expect(job.body).toBeUndefined()
  expect(() => ticketAnswer(m, ctx, ticket)).toThrow('不可访问')
  expect(operationView(m, 'a').rows.filter((r) => r.app === id)[0].execution).toBeUndefined()
  expect(detailSheet(normalize(calls(m, 'a', '本地记录').rows, '', '9999'), true)).toHaveLength(1)
  expect(agentView(m, 'a').find((a) => a.id === id)!.turns[0].paper).toBeUndefined()
})
it('本地和零证据不调用模型，记录实际跳过原因', async () => {
  const fn = vi.fn()
  for (const remote of [false, true]) {
    const a = await consult(
      remote ? { ...plan, facts: [] } : plan,
      { ...input, remote },
      undefined,
      fn,
    )
    expect(modelState(a.execution!)).toBe('未调用模型')
    expect(a.execution!.nodes.find((n) => n.name === '模型核验')!.detail).toBe(
      remote ? '无可用证据' : '本地规则',
    )
    expect(a.execution?.request).toBeUndefined()
  }
  expect(fn).not.toHaveBeenCalled()
})
it('503 只记录代理失败，严格任务与对话降级分开', async () => {
  const offline = async () => new Response('sk-do-not-log', { status: 503 })
  const a = await consultInteractive(plan, input, undefined, offline)
  expect(a.execution).toMatchObject({
    state: '降级',
    error: 'HTTP_503',
    request: { upstream: '未调用' },
  })
  const strict = traceFor(plan, input)
  await expect(consult(plan, input, undefined, offline, strict)).rejects.toThrow('未配置')
  expect(strict.state).toBe('失败')
  expect(strict.answerId).toBeUndefined()
  expect(JSON.stringify([a, strict])).not.toContain('sk-do-not-log')
})
it('非法证据拒收，保留安全编号和上游用量，响应正文及凭据不进入日志', async () => {
  for (const res of [
    Response.json({ order: ['E999'], model: 'fixture', tokens: 10 }),
    Response.json(
      { error: 'evidence', order: ['E999'], model: 'fixture', tokens: 10 },
      { status: 502 },
    ),
  ]) {
    const { m } = setup()
    const a = await consultInteractive(plan, input, undefined, async () => res)
    saveQuestion(m, 'a', input, a)
    expect(a.selected).toEqual([])
    expect(a.execution).toMatchObject({
      state: '降级',
      error: 'INVALID_EVIDENCE',
      selected: ['E999'],
      final: ['E1', 'E2', 'E3'],
    })
    expect(calls(m, 'a', '本地记录').rows[0]).toMatchObject({
      tokens: 10,
      status: '失败',
      executionId: a.execution!.id,
    })
  }
  const rejected = await consultInteractive(plan, input, undefined, async () =>
    Response.json({ model: 'sk-do-not-log', order: ['sk-do-not-log'] }),
  )
  expect(JSON.stringify(rejected)).not.toContain('sk-do-not-log')
})
it('取消在途请求，忽略迟到的成功响应', async () => {
  const ctrl = new AbortController(),
    execution = traceFor(plan, input)
  await expect(
    consultInteractive(
      plan,
      input,
      ctrl.signal,
      async () => {
        ctrl.abort()
        return mock()
      },
      execution,
    ),
  ).rejects.toThrow()
  expect(execution).toMatchObject({ state: '取消', error: 'CANCELLED' })
  expect(execution.answerId).toBeUndefined()
})
