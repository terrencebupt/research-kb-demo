import { expect, it } from 'vitest'
import { seed } from '../../src/domain/model'
import { agents } from '../../src/domain/agents'
import { calls } from '../../src/domain/consumption'
import { presetAgentId as id, presetId as library } from '../../src/domain/paperSources'
import { prepareDirectory } from '../../src/domain/directory'
import { applyAgent, ensurePaperAgent } from '../../src/application/agents'
import { agentView } from '../../src/application/agentAnswers'
import { operationView } from '../../src/application/operations'
import { prepareQuestion, saveQuestion, type Ask } from '../../src/application/paperQuestions'
import { consultInteractive } from '../../src/application/presetConsult'
import { readLegacyQuestions } from '../../src/application/researchThreads'
import type { ReadTable } from '../../src/infra/database'

const x: Ask = {
  library,
  remote: false,
  question: '穿心莲提取物能显著降低肺炎发生率吗？',
  agent: { id, version: 1, thread: 'p18', channel: '站内', parent: '' },
}
const neverRead = (() => {
  throw Error('预置问答不应读取用户库')
}) as ReadTable
function setup() {
  const m = seed()
  prepareDirectory(m)
  ensurePaperAgent(m, 'a')
  const app = () => agentView(m, 'a').find((a) => a.id === id)!
  const plan = (input: Ask = x) => prepareQuestion(m, neverRead, 'a', input)
  return { m, app, plan }
}
it('重复访问只注册一个已发布的只读应用，不影响原应用和库', () => {
  const m = seed()
  prepareDirectory(m)
  const before = structuredClone({ apps: agents(m), libs: m.knowledge })
  ensurePaperAgent(m, 'a')
  ensurePaperAgent(m, 'a')
  expect(agents(m).filter((a) => a.id !== id)).toEqual(before.apps)
  expect(m.knowledge).toEqual(before.libs)
  expect(agents(m).filter((a) => a.id === id)).toHaveLength(1)
  const app = agentView(m, 'a').find((a) => a.id === id)!
  expect(app.edit).toBeUndefined()
  expect(app.version).toBe(1)
  expect(() => applyAgent(m, 'a', { op: 'delete', id, revision: 1 })).toThrow('只读')
  expect(agentView(m, 'outside').some((a) => a.id === id)).toBe(false)
})
it('真实会话存储边界保留所选证据、完整回答与反馈，消费和问答明细关联同一回答', async () => {
  const { m, plan, app } = setup()
  const input = { ...x, remote: true }
  const answer = await consultInteractive(await plan(input), input, undefined, async () =>
    Response.json({ order: ['E2'], model: 'test-model', tokens: 31 }),
  )
  saveQuestion(m, 'a', input, answer)
  const t = app().turns[0]
  expect(t.paper?.selected).toEqual(['E2'])
  expect(t.sources).toHaveLength(3)
  expect(t.answer).toContain('0.039')
  expect(t.answer).toContain('0.112')
  expect(t.version).toBe(1)
  expect(t.answerId).toBeTruthy()
  applyAgent(m, 'a', {
    op: 'rate',
    id,
    turn: t.id,
    revision: 0,
    positive: true,
    note: '',
    categories: [],
  })
  const restored = structuredClone(m)
  prepareDirectory(restored)
  const row = operationView(restored, 'a').rows.find((r) => r.turn === t.id)!
  expect(row).toMatchObject({
    app: id,
    thread: t.thread,
    formal: true,
    answer: t.answer,
    answerId: t.answerId,
    message: t.answerId,
    feedback: { positive: true },
  })
  expect(
    calls(restored, 'a', '本地记录').rows.find((r) => r.message === row.message),
  ).toMatchObject({ tokens: 31, app: id })
  expect(agentView(restored, 'a').find((a) => a.id === id)!.turns[0].paper).toEqual(answer)
  expect(agentView(restored, 'b').find((a) => a.id === id)?.turns ?? []).toEqual([])
  expect(app().uses).toBe(1)
})
it('并发旧上下文不能覆盖已完成的上一轮，版本、渠道、库和身份必须一致', async () => {
  const { plan, m, app } = setup()
  saveQuestion(m, 'a', x, await plan())
  await expect(plan()).rejects.toThrow('新回答')
  const parent = app().turns[0].id
  for (const patch of [{ version: 2 }, { channel: 'SDK' as const }, { id: 'G' }])
    await expect(plan({ ...x, agent: { ...x.agent!, parent, ...patch } })).rejects.toThrow()
  await expect(plan({ ...x, agent: undefined })).rejects.toThrow()
  await expect(plan({ ...x, agent: { ...x.agent!, parent }, library: 'A' })).rejects.toThrow()
  await expect(prepareQuestion(m, neverRead, 'b', x)).rejects.toThrow()
  agents(m).find((a) => a.id === id)!.deleted = true
  expect(() => ensurePaperAgent(m, 'a')).toThrow()
  expect(app()).toBeUndefined()
})
it('降级和纯本地保留原回答，不冒充成功调用，不重复写入运营记录', async () => {
  const { plan, m, app } = setup()
  const input = { ...x, remote: true }
  const before = await plan(input)
  const answer = await consultInteractive(
    before,
    input,
    undefined,
    async () => new Response(null, { status: 503 }),
  )
  expect(before.model).not.toBe('本地降级')
  saveQuestion(m, 'a', input, answer)
  const t = app().turns[0]
  expect(t.paper?.model).toBe('本地降级')
  expect(t.paper?.trace.join()).toContain('服务端未配置模型')
  const next = {
    ...x,
    question: '那 CRP 呢？',
    previous: t.paper!.scope,
    agent: { ...x.agent!, parent: t.id },
  }
  saveQuestion(m, 'a', next, await plan(next))
  const rows = operationView(m, 'a').rows.filter((r) => r.app === id)
  expect(rows).toHaveLength(2)
  expect(rows[1].answer).toContain('0.023')
  expect(rows.map((r) => r.research?.mode)).toEqual(['本地降级', '本地核验'])
  const { activityKind } = await import('../../src/domain/consumption')
  expect(rows.map((r) => activityKind(r.execution!))).toEqual(['问答降级', '本地核验'])
  expect(rows.every((r) => !r.message)).toBe(true)
  expect(calls(m, 'a', '本地记录').rows.filter((r) => r.app === id)).toHaveLength(0)
})
it('旧记录只能显示问题，拒绝损坏记录和伪造回答', () => {
  const getItem = (k: string) =>
    k === 'legacy'
      ? JSON.stringify({
          threads: [
            { id: 'a', questions: ['只看预印本'], answer: '冒充回答' },
            { id: 'b', questions: [''] },
          ],
        })
      : '{'
  expect(readLegacyQuestions({ getItem }, 'legacy')).toEqual([
    { id: 'a', questions: ['只看预印本'] },
  ])
  expect(readLegacyQuestions({ getItem }, 'invalid')).toEqual([])
})

it('初始化示范应用不会新增员工交接资产或模型配置引用', async () => {
  const { inventory } = await import('../../src/domain/directory')
  const { references, system } = await import('../../src/domain/system')
  const m = seed()
  prepareDirectory(m)
  const counts = () => ({
    inventory: inventory(m),
    models: system(m).models.map((model) => references(m, model)),
  })
  const before = counts()
  ensurePaperAgent(m, 'a')
  expect(counts()).toEqual(before)
})

it('同一会话两个并发请求只有一条落库，后到的回答不能覆盖首条记录', async () => {
  const { m, app } = setup()
  const { askPaper } = await import('../../src/application/service')
  const db = await import('../../src/infra/database')
  const { vi } = await import('vitest')
  const ctx = {
    epoch: m.epoch,
    role: 'a' as const,
    session: m.sessions.a.revision,
    generation: m.directory?.changes.a,
  }
  const put = vi.fn()
  const table = (() => ({ put })) as unknown as import('../../src/infra/database').WriteTable
  // Serialize read/write callbacks, like the database's shared meta transaction.
  let queue = Promise.resolve<unknown>(undefined)
  const tx = vi.spyOn(db, 'transact').mockImplementation(async (mode, fn) => {
    if (mode === 'readonly') return fn(m, table)
    queue = queue.then(() => fn(m, table))
    return queue
  })
  try {
    const result = await Promise.allSettled([askPaper(ctx, x), askPaper(ctx, x)])
    expect(result.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(put).toHaveBeenCalledOnce()
    expect(app().uses).toBe(1)
    expect(operationView(m, 'a').rows.filter((r) => r.app === id)).toHaveLength(1)
  } finally {
    tx.mockRestore()
  }
})

it('P31 运营追问只回查同用户、同应用和同会话内有权限的上轮', async () => {
  const { m, plan, app } = setup()
  const first = await consultInteractive(await plan(x), x)
  saveQuestion(m, 'a', x, first)
  const t = app().turns[0]
  const next = {
    ...x,
    question: '那预印本呢？',
    previous: first.scope,
    agent: { ...x.agent!, parent: t.id },
  }
  const second = await consultInteractive(await plan(next), next)
  saveQuestion(m, 'a', next, second)
  const last = () => operationView(m, 'a').rows.find((r) => r.turn === app().turns[1].id)!
  expect(last().round).toBe(2)
  expect(last().research?.previous?.question).toBe(t.question)
  agents(m).find((a) => a.id === id)!.turns[0].thread = 'changed'
  expect(last().research?.previous).toBeUndefined()
})
