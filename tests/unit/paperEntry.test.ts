import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { routes } from '../../src/app/routes'
import { evaluationGate } from '../../src/domain/evaluationAccess'
import { agentView } from '../../src/application/agentAnswers'
import { applyAgent, ensurePaperAgent } from '../../src/application/agents'
import { prepareQuestion, saveQuestion } from '../../src/application/paperQuestions'
import { seed, type Meta, type Role } from '../../src/domain/model'
import { prepareDirectory } from '../../src/domain/directory'
import { kbView } from '../../src/domain/knowledge'
import { presetAgentId as id, presetId } from '../../src/domain/paperSources'
import type { ReadTable } from '../../src/infra/database'

const session = vi.hoisted(() => ({}))
vi.mock('../../src/application/session', () => ({ useSession: () => session }))
vi.mock('../../src/infra/pdf', () => ({ openPdf: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const m = seed()
  prepareDirectory(m)
  ensurePaperAgent(m, 'a')
  return m
}
async function render(m: Meta, path: string, role: Role = 'a', legacy?: string) {
  Object.assign(session, {
    role,
    data: {
      evaluation: evaluationGate(m, role),
      agents: agentView(m, role),
      knowledge: kbView(m.knowledge, role),
      rights: ['agent.查看', 'knowledge.查看', 'analytics.查看'],
      context: { epoch: m.epoch, session: m.sessions[role].revision, role },
      governance: [],
      catalog: { labels: [] },
    },
  })
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => (key.startsWith('ais.paper.dialog.v1:') ? legacy : null),
    setItem: vi.fn(),
  })
  vi.stubGlobal('history', { state: { aisEntry: 'visit' } })
  const router = createRouter({ history: createMemoryHistory(), routes })
  const app = createSSRApp({ render: () => h(RouterView) }).use(router)
  await router.push(path)
  await router.isReady()
  return renderToString(app)
}
const path = '/agent/' + id + '/chat'
it('平台原入口、已有渠道均打开同一发布版，旧记录仅展示问题', async () => {
  const m = setup()
  const legacy = JSON.stringify({
    threads: [{ id: 'old', questions: ['旧问题'], answer: '伪造答案' }],
  })
  for (const entry of [path, '/demo/apps/' + id + '/use']) {
    const html = await render(m, entry, 'a', legacy)
    expect(html).toContain('科研问题')
    expect(html).toContain('旧版对话 · 仅存问题')
    expect(html).toContain('旧问题')
    expect(html).not.toContain('伪造答案')
    expect(html).not.toContain('<article')
    expect(html).not.toContain('编辑应用')
  }
  expect(await render(m, '/agent')).toContain('href="' + path + '"')
  expect(await render(m, '/agent/G/chat')).not.toContain('科研问题')
  expect(await render(m, path + '?sdk=1')).toContain('应用或渠道不可用')
  expect(await render(m, path, 'outside')).not.toContain('科研问题')
})
it('跨入口回看同一回答标识、冲突、撤回声明与反馈，普通使用者无运营入口', async () => {
  const m = setup()
  for (const role of ['a', 'b'] as const) {
    const x = {
      library: presetId,
      question: '穿心莲提取物能显著降低肺炎发生率吗？',
      remote: false,
      agent: { id, version: 1, thread: 'thread-' + role, channel: '站内' as const, parent: '' },
    }
    const result = await prepareQuestion(m, vi.fn() as ReadTable, role, x)
    saveQuestion(m, role, x, result)
    const t = agentView(m, role)
      .find((a) => a.id === id)!
      .turns.at(-1)!
    applyAgent(m, role, {
      op: 'rate',
      id,
      turn: t.id,
      positive: true,
      note: '',
      revision: 0,
      categories: [],
    })
    const restored = structuredClone(m)
    prepareDirectory(restored)
    const html = await render(restored, path, role)
    for (const expected of [
      '显著性变化',
      '对比两版',
      '已撤回',
      '已赞',
      'data-version="1"',
      'data-thread="' + t.thread + '"',
      'data-answer="' + t.answerId + '"',
      'data-turn="' + t.id + '"',
    ])
      expect(html).toContain(expected)
    expect(html.includes('问答详情')).toBe(role === 'a')
    expect(html.includes('评测中心')).toBe(role === 'a')
    expect(html.match(/<article /g)).toHaveLength(1)
  }
})
it('同库多个可用智能体由用户选择，无授权、无绑定、库归档不回退到公开内容', async () => {
  const m = setup()
  const lib = structuredClone(m.knowledge.libraries[0])
  lib.id = 'research-18'
  lib.name = '自建科研库'
  m.knowledge.libraries.push(lib)
  prepareDirectory(m)
  lib.research = true
  const legacy = '/knowledge/assistant?library=' + lib.id
  expect(await render(m, legacy)).toContain('创建私有科研助手')
  for (const name of ['private-one', 'private-two'])
    applyAgent(m, 'a', { op: 'paperAssistant', id: name, library: lib.id })
  const html = await render(m, legacy)
  expect(html).toContain('选择已绑定的智能体')
  for (const name of ['private-one', 'private-two'])
    expect(html).toContain('/agent/' + name + '/chat?library=' + lib.id)
  expect(await render(m, legacy, 'b')).not.toContain('private-one')
  expect(await render(m, legacy, 'b')).not.toContain('创建私有科研助手')
  lib.state = '已归档'
  expect(await render(m, legacy)).toContain('已归档')
  expect(await render(m, '/agent/private-one/chat')).toContain('科研库已停用')
  expect(await render(m, '/knowledge/assistant?library=missing')).toContain('无权')
  expect(await render(m, path + '?library=missing')).not.toContain('科研问题')
})
it('本机与 Pages 默认进入平台首页，评测深链读取演示结果且不写正式回答', async () => {
  const m = setup()
  expect(routes.find((r) => r.path === '/')?.redirect).toBe('/home')
  const html = await render(m, path + '?view=evaluation')
  expect(html).toContain('评测中心')
  expect(html).toContain('科研核验')
  expect(html).toContain('69/70')
  expect(html).toContain('返回科研助手')
  expect(agentView(m, 'a').find((a) => a.id === id)!.uses).toBe(0)
  const reader = await render(m, path + '?view=evaluation', 'b')
  expect(reader).toContain('无权查看该应用的评测')
  expect(reader).not.toContain('Bad Case 跟踪')
})
it('普通制度助手沿用原问答、评价及明细，不出现论文对比', async () => {
  const m = setup()
  const { ask, done, read } = await import('./agentFixture')
  ask(m, 'normal-1', '本次归档要交什么？', 'a')
  await done(m)
  const t = read(m, 'a')
  expect(t.answer).toContain('费用凭证')
  applyAgent(m, 'a', {
    op: 'rate',
    id: 'G',
    turn: t.id,
    positive: true,
    note: '',
    revision: 0,
    categories: [],
  })
  const { operationView } = await import('../../src/application/operations')
  expect(operationView(m, 'a').rows.find((r) => r.turn === t.id)).toMatchObject({
    answerId: t.answerId,
    feedback: { positive: true },
    formal: true,
  })
  expect(t.paper).toBeUndefined()
  expect(agentView(m, 'a').find((a) => a.id === id)!.uses).toBe(0)
})

it('P19 按回答标识深链回看送评，错误标识不切换到其他题目', async () => {
  const m = setup()
  const x = {
    library: presetId,
    question: '穿心莲提取物能显著降低肺炎发生率吗？',
    remote: false,
    agent: { id, version: 1, thread: 'share', channel: '站内' as const, parent: '' },
  }
  const a = await prepareQuestion(m, vi.fn() as ReadTable, 'a', x)
  saveQuestion(m, 'a', x, a)
  const link = path + '?view=evaluation&answer='
  const send = vi.fn()
  vi.stubGlobal('fetch', send)
  const direct = await render(m, link + a.execution!.answerId)
  expect(direct).toContain('评测中心')
  expect(direct).toContain('科研核验')
  expect(direct).toContain('data-execution="' + a.execution!.id + '"')
  expect(await render(m, link + 'unknown')).toContain('原回答不可访问')
  expect(await render(m, link + a.execution!.answerId, 'b')).not.toContain(a.execution!.id)
  expect(send).not.toHaveBeenCalled()
})

it('P25 丁可问公开案例，投影中只留答复，不返回证据原文、评测与执行详情', async () => {
  const m = setup()
  const x = {
    library: presetId,
    question: '穿心莲提取物能显著降低肺炎发生率吗？',
    remote: false,
    agent: { id, version: 1, thread: 'qa', channel: '站内' as const, parent: '' },
  }
  const a = await prepareQuestion(m, vi.fn() as ReadTable, 'qa', x)
  saveQuestion(m, 'qa', x, a)
  const t = agentView(m, 'qa')
    .find((v) => v.id === id)!
    .turns.at(-1)!
  expect(t.answer).toContain('0.112')
  expect(t.answer).not.toContain('待确认')
  expect(t.paper).toBeUndefined()
  expect(t.sources).toEqual([])
  expect(evaluationGate(m, 'qa')).toMatchObject({
    preset: 'chat',
    presetEvidence: false,
    sources: [],
  })
  const html = await render(m, path, 'qa')
  expect(html).toContain('0.112')
  for (const text of [
    '评测中心',
    '评测回答',
    '案例与错引测试',
    a.execution!.id,
    a.facts[0].source.quote,
  ])
    expect(html).not.toContain(text)
})
