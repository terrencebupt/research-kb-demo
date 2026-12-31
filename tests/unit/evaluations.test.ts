import { applyAgent } from '../../src/application/agents'
import { failAnswer, pendingAnswers } from '../../src/application/agentAnswers'
import { issueBoard, actIssue, registerIssue } from '../../src/application/issues'
import type { Command, Origin } from '../../src/domain/issues'
import {
  createCitationExercise,
  runExperiment,
  archiveBatches,
  readReport,
  verifyEvaluationAccess,
} from '../../src/application/evaluations'
import {
  selectReport,
  exportReport,
  changes,
  delta,
  executionDifference,
  compare,
} from '../../src/domain/evaluationReport'
import { experiments } from '../../src/domain/paperFaults'
import { bench, injections } from '../../src/domain/paperBench'
import { textOf } from '../../src/domain/paperQA'
import { openPreset } from '../../src/application/researchPreset'
import { publicTrial } from '../../src/application/paperTracking'
import type { Batch } from '../../src/application/paperBench'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as db from '../../src/infra/database'
import { seed, type Meta } from '../../src/domain/model'
import { calls } from '../../src/domain/consumption'
import { agents } from '../../src/domain/agents'
import { prepareDirectory } from '../../src/domain/directory'
import { presetId } from '../../src/application/researchPreset'
import type { Context } from '../../src/application/service'
import {
  datasetKey,
  latest,
  parseCases,
  sampleCases,
  type Settings,
  type Run,
} from '../../src/domain/evaluations'
import {
  workspace,
  getTask,
  publishSet,
  startTask,
  stepTask,
  updateTask,
} from '../../src/application/evaluations'
let m: Meta, ctx: Context
beforeEach(() => {
  m = seed()
  prepareDirectory(m)
  ctx = {
    role: 'a',
    epoch: m.epoch,
    session: m.sessions.a.revision,
    generation: m.directory!.changes.a,
  }
  const store = new Map()
  const table = () => ({
    get: async (key: unknown) => structuredClone(store.get(JSON.stringify(key))),
    put: async (v: unknown, key: unknown) => store.set(JSON.stringify(key), structuredClone(v)),
  })
  let queue = Promise.resolve()
  vi.spyOn(db, 'transact').mockImplementation((_mode, fn) => {
    const run = queue.then(() => fn(m, table as unknown as db.WriteTable))
    queue = run.then(
      () => {},
      () => {},
    )
    return run
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(Error('禁止联网'))),
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const ordinary = { name: '出行制度', library: 'A', rows: sampleCases }
async function setup(pack?: '20' | '50' | '70'): Promise<Settings> {
  const d = await publishSet(
    ctx,
    pack ? { pack, rows: [], library: presetId, name: '题包' + pack } : ordinary,
  )
  const target = (await workspace(ctx)).targets.find((t) => t.app && t.library === d.library)!
  return {
    target,
    dataset: datasetKey(d),
    rules: ['检索', '回答', '引用'],
    remote: false,
    mode: '重新执行',
  }
}
async function finish(run: Run) {
  for (let i = 0; i < run.rows.length && run.state === '运行中'; i++)
    run = await stepTask(ctx, run.id, run.revision)
  return run
}
it('导入按行校验，发布新版本保留原题和历史任务，制度题复用正式检索但不写会话', async () => {
  const x = sampleCases[0]
  expect(() => parseCases([x, x], [x.evidence])).toThrow('重复')
  expect(() => parseCases([{ id: '1' }], [])).toThrow('问题')
  expect(() => parseCases([x], [])).toThrow('证据无效')
  const s = await setup()
  const run = await finish(await startTask(ctx, s, 'a'))
  expect(run.rows.map((r) => [r.status, latest(r)?.error, latest(r)?.checks])).toEqual(
    sampleCases.map(() => ['通过', undefined, { 检索: true, 回答: true, 引用: true }]),
  )
  expect(run.rows.every((r) => !latest(r)?.output?.paper)).toBe(true)
  expect(agents(m).find((v) => v.id === 'G')!.turns).toHaveLength(0)
  const next = await publishSet(ctx, {
    ...ordinary,
    previous: s.dataset,
    rows: [{ id: 'new', question: '还有什么？' }],
  })
  expect(next.version).toBe(2)
  expect((await getTask(ctx, 'a')).dataset).toBe(s.dataset)
  await expect(publishSet(ctx, { ...ordinary, previous: s.dataset })).rejects.toThrow('最新版本')
  await expect(startTask(ctx, { ...s, dataset: datasetKey(next) }, 'b')).rejects.toThrow('预期')
  const manual = await finish(
    await startTask(ctx, { ...s, dataset: datasetKey(next), rules: ['人工评审'] }, 'c'),
  )
  expect(manual.state).toBe('待评审')
  expect(
    (
      await updateTask(ctx, 'c', manual.revision, {
        op: '评审',
        id: 'new',
        note: '信息不足，正确拒答',
        pass: true,
      })
    ).rows[0].status,
  ).toBe('通过')
  expect(fetch).not.toHaveBeenCalled()
})
it('双击、暂停、恢复和取消不增加分母；权限变化后隐藏快照', async () => {
  const s = await setup()
  const run = await startTask(ctx, s, 'a')
  await expect(startTask(ctx, s, 'a')).rejects.toThrow('已创建')
  const res = await Promise.allSettled([
    stepTask(ctx, 'a', run.revision),
    stepTask(ctx, 'a', run.revision),
  ])
  expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  const paused = await updateTask(ctx, 'a', (await getTask(ctx, 'a')).revision, { op: '暂停' })
  await expect(stepTask(ctx, 'a', paused.revision)).rejects.toThrow()
  const resumed = await updateTask(ctx, 'a', paused.revision, { op: '继续' })
  const canceled = await updateTask(ctx, 'a', resumed.revision, { op: '取消' })
  expect(canceled.rows.map((r) => r.status)).toEqual(['通过', '已取消', '已取消'])
  agents(m).find((a) => a.id === 'G')!.deleted = true
  await expect(getTask(ctx, 'a')).rejects.toThrow('授权')
  expect((await workspace(ctx)).tasks).toHaveLength(0)
})
it('知识调试、独立评分、回放及模拟移除引用互不污染', async () => {
  const s = await setup()
  const target = (await workspace(ctx)).targets.find((t) => t.library === 'A' && !t.app)!
  const debug = await finish(
    await startTask(ctx, { ...s, mode: '知识调试', target, rules: ['回答'] }, 'debug'),
  )
  expect(latest(debug.rows[0])?.checks).toEqual({ 回答: true })
  const replay = await finish(
    await startTask(
      ctx,
      { ...s, target, source: 'debug', mode: '回放评分', rules: ['检索'] },
      'replay',
    ),
  )
  expect(latest(replay.rows[0])?.checks).toEqual({ 检索: true })
  expect(latest(replay.rows[0])?.output?.trace.id).toEqual(latest(debug.rows[0])?.output?.trace.id)
  const sim = await finish(
    await startTask(
      ctx,
      { ...s, target, source: 'debug', mode: '模拟注入', inject: 'TR-02', rules: ['引用'] },
      'sim',
    ),
  )
  expect(sim.rows.map((r) => r.status)).toEqual(['通过', '未通过', '通过'])
  expect(latest((await getTask(ctx, 'debug')).rows[1])?.output?.sources.length).toBeGreaterThan(0)
})
it('原 20 + 扩展 50 题可导入并保留冻结基线', async () => {
  await setup('20')
  await setup('50')
  const s = await setup('70')
  expect((await workspace(ctx)).datasets.map((d) => d.rows.length)).toEqual([70, 50, 20])
  const run = await finish(await startTask(ctx, s, 'all'))
  expect(
    run.rows.filter((r) => r.status !== '通过').map((r) => [r.id, r.status, latest(r)?.error]),
  ).toEqual([['A01', '未通过', undefined]])
  expect(fetch).not.toHaveBeenCalled()
}, 20000)
it('503 严格失败，单题重试保留记录，回放锁定重试前结果', async () => {
  const s = { ...(await setup('20')), remote: true }
  await expect(startTask(ctx, s, 'run')).rejects.toThrow('费用')
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(async (_, opt) =>
      Response.json({
        model: 'test',
        order: JSON.parse(String(opt!.body)).evidence.map((v: { id: string }) => v.id),
      }),
    )
  const run = await finish(await startTask(ctx, s, 'run', true))
  expect(run.rows.filter((r) => r.status === '失败')).toHaveLength(1)
  expect(latest(run.rows[0])?.error).toBe('HTTP_503')
  const replay = await startTask(
    ctx,
    { ...s, mode: '回放评分', remote: false, source: 'run' },
    'old',
  )
  await expect(
    updateTask(ctx, 'run', run.revision, { op: '重试', id: run.rows[0].id }),
  ).rejects.toThrow('费用')
  const next = await finish(
    await updateTask(ctx, 'run', run.revision, { op: '重试', id: run.rows[0].id, approved: true }),
  )
  expect(next.rows).toHaveLength(20)
  expect(next.rows[0].attempts).toHaveLength(2)
  expect(latest(next.rows[0])?.output).toBeDefined()
  const { readUsage } = await import('../../src/application/service')
  const confirmed = vi.mocked(fetch).mock.calls.length - 1
  const recorded = () => calls(m, 'a', '本地记录').rows.filter((c) => c.origin === '评测')
  expect(recorded()).toHaveLength(confirmed)
  vi.mocked(fetch).mockClear()
  expect((await finish(replay)).rows[0].status).toBe('失败')
  const usage = await readUsage(ctx, '本地记录')
  expect(usage.activity.filter((v) => v.kind === '请求失败')).toHaveLength(1)
  expect(usage.activity.filter((v) => v.kind === '实时执行')).toHaveLength(confirmed)
  expect(usage.activity.filter((v) => v.kind === '历史回放')).toHaveLength(20)
  m.paperDebugCalls!.push(structuredClone(m.paperDebugCalls![0]))
  expect(recorded()).toHaveLength(confirmed)
  agents(m).find((a) => a.id === s.target.app)!.deleted = true
  expect(recorded()).toHaveLength(0)
  expect(fetch).not.toHaveBeenCalled()
})
it('暂停后迟到的模型响应不覆盖任务', async () => {
  const s = { ...(await setup('20')), remote: true }
  let notify!: () => void, respond!: (v: Response) => void
  const sent = new Promise<void>((resolve) => (notify = resolve))
  const wait = new Promise<Response>((resolve) => (respond = resolve))
  vi.mocked(fetch).mockImplementation(() => {
    notify()
    return wait
  })
  const run = await startTask(ctx, s, 'a', true)
  const step = stepTask(ctx, 'a', run.revision)
  await sent
  const active = await getTask(ctx, 'a')
  const paused = await updateTask(ctx, 'a', active.revision, { op: '暂停' })
  respond(new Response(null, { status: 503 }))
  await expect(step).rejects.toThrow('迟到')
  expect(await getTask(ctx, 'a')).toEqual(paused)
})
it('指定智能体版本锁定配置，当前绑定撤销后禁止继续执行', async () => {
  const s = await setup()
  const app = agents(m).find((a) => a.id === 'G')!
  const next = structuredClone(app.versions[0])
  next.config.recall = 0
  app.versions.push(next)
  const target = (await workspace(ctx)).targets.find((t) => t.app === 'G' && t.version === 2)!
  const prior = await finish(await startTask(ctx, s, 'v1'))
  const current = await finish(await startTask(ctx, { ...s, target, rules: ['检索'] }, 'v2'))
  expect(prior.rows.map((r) => r.status)).toEqual(['通过', '通过', '通过'])
  expect(current.rows.map((r) => r.status)).toEqual(['未通过', '未通过', '未通过'])
  next.config.libraries = []
  await expect(getTask(ctx, 'v1')).rejects.toThrow('授权')
})
it('科研模拟保留原始证据与轨迹，以副本实际缺失的引用触发评分失败', async () => {
  const s = await setup('20')
  const base = await finish(await startTask(ctx, s, 'original'))
  const row = base.rows.find((r) => r.status === '通过' && latest(r)?.output?.sources.length)!
  const injected = await finish(
    await startTask(
      ctx,
      { ...s, mode: '模拟注入', rules: ['引用'], inject: row.id, source: base.id },
      'injected',
    ),
  )
  const copy = injected.rows.find((r) => r.id === row.id)!
  expect(latest(copy)?.checks).toEqual({ 引用: false })
  expect(latest(copy)?.output?.sources).toHaveLength(0)
  expect((await getTask(ctx, base.id)).rows).toEqual(base.rows)
})

it('P30 按当前权限验证六类副本，清除故障后独立复跑，正式任务、会话与治理保持不变', async () => {
  const s = await setup('20')
  const run = await finish(await startTask(ctx, s, 'isolated'))
  const before = structuredClone(m)
  for (const x of experiments) {
    const test = await runExperiment(ctx, run.id, x.code)
    expect(test.copy.errors, x.code).toEqual([x.expected])
    expect(test.original.errors).toEqual([])
    if (x.code === 'F05') {
      expect(test.copy.summary).toBe(test.original.summary)
      expect(test.copy.check.declared).toEqual(test.original.check.declared)
      expect(test.copy.check.actual?.page).toBe(21)
    }
    if (x.code === 'F04') {
      expect(test.copy.summary).toContain('0.039')
      expect(test.copy.withdrawal).toBeUndefined()
    }
    if (x.code === 'F06') expect(test.copy.check.actual).toBeUndefined()
    const restored = await runExperiment(ctx, run.id, x.code, true)
    expect(restored.copy).toEqual(test.original)
    expect(restored.success).toBe(true)
  }
  expect(await getTask(ctx, run.id)).toEqual(run)
  expect(m).toEqual(before)
  expect(fetch).not.toHaveBeenCalled()
  await expect(runExperiment({ ...ctx, role: 'editor' }, run.id, 'F05')).rejects.toThrow()
  await expect(runExperiment(ctx, run.id, 'B01')).rejects.toThrow()
})
it('P21 对齐 70 题快照、逐条指标、屏蔽与追问条件，以及导出的实际对象', async () => {
  const s = await setup('70')
  const finished = await finish(await startTask(ctx, s, 'report'))
  const { current } = await readReport(ctx, finished.id)
  const v = selectReport(current, undefined, {})
  expect(v.cards.slice(0, 5).map((c) => c.ratio)).toEqual([
    '69/70',
    '137/137',
    '138/139',
    '147/147',
    '0/66',
  ])
  for (const [i, l] of v.lines.entries()) {
    expect(l.item.question.trial).toEqual(bench[i])
    const out = l.item.attempt!.output!,
      p = out.paper!
    expect(out.text).toBe(textOf(p.answer!))
    expect(out.trace.id).toBe(p.answer?.execution?.id)
    expect(p.targets!.map((x) => x.key)).toEqual(bench[i].required)
    expect(p.targets!.every((t) => t.reference?.includes('#page='))).toBe(true)
    expect(p.proofs!.every((t) => !t.correct || t.reference?.includes('#page='))).toBe(true)
    expect(p.proofs!.map((x) => x.id)).toEqual(p.answer?.facts.map((f) => f.id))
    expect(p.proofs!.filter((x) => x.counted && x.correct)).toHaveLength(p.correct)
    expect(p.proofs!.filter((x) => x.landed)).toHaveLength(p.landed)
    expect(out.sources).toEqual(p.answer!.facts.map((f) => f.source))
  }
  for (const [group, n] of [
    ['有上轮', 10],
    ['屏蔽来源', 6],
    ['无观点', 4],
  ] as const) {
    const view = selectReport(current, undefined, { group })
    expect(view.visible).toHaveLength(n)
    for (const card of view.cards) {
      const file = exportReport(current, undefined, { group, metric: card.metric, part: '命中' })
      expect(file.objects).toEqual(card.all.filter((x) => x.hit))
      expect(file.range).toEqual(view.lines.map((l) => l.id))
      expect(file.rows.map((r) => r.id)).toEqual([...new Set(file.objects.map((r) => r.id))])
    }
  }
  const miss = selectReport(current, undefined, { metric: '引用正确', part: '未命中' })
  expect(miss.entries).toMatchObject([{ id: 'A01', anchor: 'claim-E4' }])
  expect(miss.lines[0].item.attempt?.output?.paper?.review).toEqual({
    revision: 'P12.1',
    claim: 'E4',
    correct: 4,
    cited: 4,
  })
  expect(selectReport(current, undefined, { metric: '版本不符', part: '命中' }).entries).toEqual([])
  expect(
    selectReport(current, undefined, { search: '不存在' }).cards.every((c) => c.ratio === '不适用'),
  ).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})
it('P21 同题比较双向核对新增、修复、持续、均通过、不可比，旧批次不可用时拒绝读取', async () => {
  const s = await setup('20')
  await finish(await startTask(ctx, s, 'base'))
  const c = await readReport(ctx, 'base')
  const first = c.current.task.rows.find(
    (r) => r.status === '通过' && latest(r)?.output?.sources.length,
  )!
  await finish(
    await startTask(ctx, { ...s, source: 'base', mode: '模拟注入', inject: first.id }, 'changed'),
  )
  const { current, previous } = await readReport(ctx, 'changed', 'base')
  const results = compare(current, previous)
  expect(results.filter((r) => r.change === '新增失败').map((l) => l.id)).toEqual([first.id])
  expect(executionDifference(results.find((r) => r.id === first.id)!)).toContain('同一次执行')
  expect(delta(results.find((r) => r.id === first.id)!)).toContain('引用')
  expect(compare(previous!, current).find((l) => l.id === first.id)?.change).toBe('修复')
  expect(results.filter((l) => l.change === '持续失败').map((l) => l.id)).toEqual(['A01'])
  expect(results.filter((l) => l.change === '两次均通过')).toHaveLength(18)
  previous!.dataset = structuredClone(previous!.dataset)
  previous!.dataset.rows[1].question = '变更问题'
  previous!.task.rows.pop()
  expect(selectReport(current, previous, { change: changes[4] }).visible).toHaveLength(2)
  agents(m).find((a) => a.id === s.target.app)!.deleted = true
  await expect(readReport(ctx, 'changed', 'base')).rejects.toThrow('不可用')
  expect(fetch).not.toHaveBeenCalled()
})
it('P21 保存科研批次不重跑历史，缺失明细不补算，六个注入只改副本', async () => {
  const shelf = openPreset()
  const row = publicTrial(shelf, 'A01')
  delete row.proofs
  delete row.answer!.execution
  const b: Batch = {
    id: 'history',
    ids: ['A01'],
    owner: ctx.role,
    started: Date.now(),
    rows: [row],
    remote: false,
    library: presetId,
    policy: 'P6.1',
    revision: shelf.revision,
    sources: [],
    access: 0,
  }
  await archiveBatches(ctx, [b])
  const { current } = await readReport(ctx, b.id)
  expect(selectReport(current, undefined, {}).cards[2].ratio).toBe('不适用')
  expect(current.task.rows[0].attempts[0].output?.trace).toBeUndefined()
  expect(injections).toHaveLength(6)
  for (const f of injections) {
    expect(f.copy.claims).not.toEqual(f.original.claims)
    expect(f.actual).toEqual([f.expected])
  }
  expect(fetch).not.toHaveBeenCalled()
})

function point(run: Run, id: string): Origin {
  return { kind: '评测', run: run.id, row: id, ref: latest(run.rows.find((r) => r.id === id)!)!.id }
}
const detail = async (id: string) => (await issueBoard(ctx, id)).detail!
async function doIssue(id: string, x: Command) {
  await actIssue(ctx, id, (await detail(id)).issue.revision, x)
  return (await detail(id)).issue
}
async function resumeIssue(id: string) {
  const run = await getTask(ctx, id)
  return finish(await updateTask(ctx, id, run.revision, { op: '继续' }))
}
const close = { op: '关闭', note: '已逐项核对' } as const
it('P22 注入查重、并发冲突、恢复、重开与撤权，保留首轮证据', async () => {
  const s = await setup()
  await finish(await startTask(ctx, s, 'base'))
  const run = await finish(
    await startTask(ctx, { ...s, source: 'base', mode: '模拟注入', inject: 'TR-01' }, 'inject'),
  )
  const o = point(run, 'TR-01')
  const id = await registerIssue(ctx, o)
  expect(await registerIssue(ctx, o)).toBe(id)
  expect((await issueBoard(ctx, '', o)).detail?.issue.id).toBe(id)
  await expect(registerIssue(ctx, point(run, 'TR-02'))).rejects.toThrow()
  const x = { op: '变更', kind: '模拟注入', note: '核对未移除引用的原始批次' } as const
  const results = await Promise.allSettled([actIssue(ctx, id, 1, x), actIssue(ctx, id, 1, x)])
  expect(results.map((v) => v.status)).toEqual(['fulfilled', 'rejected'])
  expect((await doIssue(id, close)).outcome).toBe('模拟恢复')
  expect((await doIssue(id, { op: '重开', note: '再次确认' })).fix).toBeUndefined()
  await expect(doIssue(id, close)).rejects.toThrow('关联变更')
  expect(await getTask(ctx, 'inject')).toEqual(run)
  agents(m).find((a) => a.id === 'G')!.deleted = true
  expect((await issueBoard(ctx)).rows[0].state).toBe('不可用')
  await expect(actIssue(ctx, id, 4, close)).rejects.toThrow('材料')
})
it('P22 A01 补标须引用已核验的复核记录，不改首轮命中率', async () => {
  const run = await finish(await startTask(ctx, await setup('70'), 'A'))
  const id = await registerIssue(ctx, point(run, 'A01'))
  const linked = await doIssue(id, { op: '变更', kind: '标注争议', note: '核对 E4 引文' })
  expect(linked.fix).toMatchObject({ from: 'P6.1', to: 'P12.1' })
  expect((await doIssue(id, close)).outcome).toBe('重新标注')
  expect(await getTask(ctx, 'A')).toEqual(run)
})
it('P22 策略修订只认新发布版本，同题与全量完成后由处理人审批', async () => {
  const s = await setup()
  const app = agents(m).find((a) => a.id === 'G')!
  const bad = structuredClone(app.versions[0])
  bad.config.recall = 0
  app.versions.push(bad)
  const target = (await workspace(ctx)).targets.find((x) => x.app === 'G' && x.version === 2)!
  const run = await finish(await startTask(ctx, { ...s, target }, 'old'))
  const id = await registerIssue(ctx, point(run, 'TR-01'))
  const x = { op: '变更', kind: '策略修订', note: '恢复选证数量' } as const
  await expect(doIssue(id, x)).rejects.toThrow('新发布版本')
  app.versions.push(structuredClone(app.versions[0]))
  await doIssue(id, x)
  const tests = (await doIssue(id, { op: '验证' })).tests!
  await resumeIssue(tests.single)
  await expect(doIssue(id, close)).rejects.toThrow('全量回归')
  expect((await resumeIssue(tests.full)).rows).toHaveLength(3)
  await expect(doIssue(id, { op: '关闭', note: ' ' })).rejects.toThrow('理由')
  const done = await doIssue(id, close)
  expect(done.outcome).toBe('策略修订已验证')
  expect(done.events.at(-1)?.by).toBe(ctx.role)
  expect(await getTask(ctx, 'old')).toEqual(run)
})
it('P22 正式反馈先改写复核，分派校验，知识修订全量新增退化逐题处置', async () => {
  const s = await setup()
  const run = await finish(
    await startTask(ctx, { ...s, rules: ['回答', '人工评审'] }, 'feedback-base'),
  )
  for (const row of run.rows) {
    const r = await getTask(ctx, run.id)
    await updateTask(ctx, r.id, r.revision, { op: '评审', id: row.id, pass: true, note: '通过' })
  }
  const app = agents(m).find((a) => a.id === 'G')!
  const question = '小甲这次归档要交什么？'
  app.turns.push({
    id: 't',
    user: 'a',
    time: 1,
    attempt: 1,
    thread: 'demo',
    version: 1,
    appName: '出差',
    due: 0,
    fault: '',
    question,
    channel: '站内',
    state: '已完成',
    answerId: 'a1',
    answer: '示例回答',
    sources: [],
    context: [],
    candidates: [],
    feedback: {
      id: 'f',
      positive: false,
      categories: ['其他'],
      note: '补充信息',
      at: 1,
      updated: 1,
      revision: 1,
      status: '待处理',
      log: [],
    },
  })
  const id = await registerIssue(ctx, { kind: '反馈', app: 'G', ref: 'f', turn: 't' })
  await expect(doIssue(id, { op: '分派', owner: 'qa' })).rejects.toThrow('无权')
  const assigned = await doIssue(id, { op: '分派', owner: 'editor' })
  expect(assigned.owner).toBe('editor')
  await doIssue(id, { op: '分派', owner: 'a' })
  const draft = { op: '脱敏', question, expected: '行程单', evidence: 'X@1' } as const
  await expect(doIssue(id, draft)).rejects.toThrow('改写')
  await expect(doIssue(id, { ...draft, question: '示例 12345678901' })).rejects.toThrow('脱敏')
  await doIssue(id, { ...draft, question: sampleCases[0].question })
  expect((await workspace(ctx)).datasets).toHaveLength(1)
  const reviewed = await doIssue(id, { op: '复核', note: '去除人名并核对', baseline: run.id })
  expect(reviewed.reviewed).toBeTruthy()
  expect(JSON.stringify(reviewed)).not.toContain(question)
  m.knowledge.libraries.find((l) => l.id === 'A')!.revision++
  await doIssue(id, { op: '变更', kind: '知识修订', note: '补充归档说明' })
  const tests = (await doIssue(id, { op: '验证' })).tests!
  for (const test of [tests.single, tests.full]) {
    const task = await resumeIssue(test)
    for (const row of task.rows) {
      const r = await getTask(ctx, test)
      await updateTask(ctx, test, r.revision, {
        op: '评审',
        id: row.id,
        pass: row.id !== 'TR-02',
        note: '人工核验',
      })
    }
  }
  expect((await detail(id)).info.failed?.text).toBe('示例回答')
  expect((await detail(id)).comparison?.run).toBe(tests.single)
  await expect(doIssue(id, close)).rejects.toThrow('未处置')
  const lost = (await detail(id)).results!.lost
  expect(lost.map((x) => x.id)).toEqual(['TR-02'])
  await doIssue(id, { op: '处置', attempt: lost[0].attempt, note: '转交出行审批规则维护人' })
  expect((await doIssue(id, close)).outcome).toBe('知识修订已验证')
  const sealed = await getTask(ctx, tests.full)
  await expect(
    updateTask(ctx, sealed.id, sealed.revision, { op: '重试', id: 'TR-02' }),
  ).rejects.toThrow('锁定')
  expect(fetch).not.toHaveBeenCalled()
})
it('P22 非注入失败与后续模拟分开登记，跨身份只允许被分派且有权的处理人访问', async () => {
  const agent = agents(m).find((a) => a.id === 'G')!
  applyAgent(m, 'a', {
    op: 'send',
    id: 'G',
    question: sampleCases[0].question,
    turn: 'retry',
    thread: 'case',
    channel: '站内',
  })
  expect(failAnswer(m, pendingAnswers(m)[0])).toBe(true)
  const origin = { kind: '执行失败', app: 'G', turn: 'retry', ref: '1' } as const
  const id = await registerIssue(ctx, origin)
  applyAgent(m, 'a', { op: 'retry', id: 'G', turn: 'retry', attempt: 1 })
  agent.turns[0].fault = '模型超时'
  expect(failAnswer(m, pendingAnswers(m)[0])).toBe(true)
  expect((await detail(id)).info).toMatchObject({ simulation: false, detail: '检索故障' })
  const second = await registerIssue(ctx, { ...origin, ref: '2' })
  expect(second).not.toBe(id)
  expect((await detail(second)).info.simulation).toBe(true)
  await expect(
    doIssue(id, { op: '变更', kind: '模拟注入', note: '尝试错误归类' }),
  ).rejects.toThrow()
  const editor: Context = {
    ...ctx,
    role: 'editor',
    generation: m.directory!.changes.editor,
    session: m.sessions.editor.revision,
  }
  expect((await issueBoard(editor)).rows).toHaveLength(0)
  const assigned = await doIssue(id, { op: '分派', owner: 'editor' })
  expect((await issueBoard(editor, id)).detail?.issue.id).toBe(id)
  delete agent.members.editor
  expect((await issueBoard(editor)).rows[0].state).toBe('不可用')
  await expect(
    actIssue(editor, id, assigned.revision, { op: '分派', owner: 'a' }),
  ).rejects.toThrow()
})

it('P25 撤销应用或库内证据后，历史计数、任务详情、报告与导出前复查同步收回', async () => {
  const settings = await setup()
  const run = await finish(await startTask(ctx, settings, 'withdraw'))
  const g = agents(m).find((a) => a.id === settings.target.app)!
  expect((await workspace(ctx)).tasks.map((t) => t.id)).toEqual([run.id])
  expect((await readReport(ctx, run.id)).target.app).toBe(g.id)
  g.deleted = true
  expect((await workspace(ctx)).tasks).toEqual([])
  await expect(getTask(ctx, run.id)).rejects.toThrow()
  await expect(readReport(ctx, run.id)).rejects.toThrow()
  g.deleted = false
  const l = m.knowledge.libraries.find((l) => l.id === 'A')!
  const doc = l.items.find((i) => i.id === 'X')!
  doc.state = '已删除'
  const book = await workspace(ctx)
  expect(book.datasets).toHaveLength(0)
  expect(book.tasks).toHaveLength(0)
  await expect(readReport(ctx, run.id)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

it('P25 冻结归档按目标授权读取，撤销示范应用后不再计数或允许导出', async () => {
  const shelf = openPreset()
  const b: Batch = {
    id: 'p25',
    ids: ['B01'],
    owner: ctx.role,
    started: 1,
    rows: [publicTrial(shelf, 'B01')],
    remote: false,
    library: presetId,
    policy: 'P6.1',
    revision: shelf.revision,
    sources: [],
    access: 0,
  }
  await archiveBatches(ctx, [b])
  const a = agents(m).find((a) => a.preset === 'papers')!
  expect((await workspace(ctx)).archives.map((v) => v.id)).toEqual(['p25'])
  const report = await readReport(ctx, b.id)
  expect(report.current.task.rows[0].id).toBe('B01')
  expect(report.target.app).toBe(a.id)
  await verifyEvaluationAccess(ctx, presetId, a.id)
  a.deleted = true
  expect((await workspace(ctx)).archives).toHaveLength(0)
  await expect(verifyEvaluationAccess(ctx, presetId, a.id)).rejects.toThrow()
  await expect(readReport(ctx, b.id)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

it('P29 指定题号、刷新后继续、子集回放、失败来源及处理状态均按题号定位', async () => {
  const settings = await setup()
  for (const caseIds of [[], ['TR-02', 'TR-02'], ['missing']])
    await expect(startTask(ctx, { ...settings, caseIds }, 'bad')).rejects.toThrow()
  const task = await startTask(ctx, { ...settings, caseIds: ['TR-03', 'TR-02'] }, 'part')
  const paused = await updateTask(ctx, task.id, task.revision, { op: '暂停' })
  expect(await getTask(ctx, task.id)).toEqual(paused)
  const run = await finish(await updateTask(ctx, task.id, paused.revision, { op: '继续' }))
  expect(run.rows.map((r) => [r.id, r.status])).toEqual([
    ['TR-02', '通过'],
    ['TR-03', '通过'],
  ])
  await expect(
    startTask(ctx, { ...settings, mode: '回放评分', source: task.id, caseIds: ['TR-01'] }, 'wrong'),
  ).rejects.toThrow('范围')
  const copy = await finish(
    await startTask(
      ctx,
      { ...settings, mode: '模拟注入', source: task.id, caseIds: ['TR-03'], inject: 'TR-03' },
      'copy',
    ),
  )
  const out = latest(copy.rows[0])!.output!
  expect(out.text).toEqual(latest(run.rows[1])?.output?.text)
  expect(out.trace).toEqual(latest(run.rows[1])?.output?.trace)
  expect(out.checksTrace?.parent).toBe(out.trace.id)
  expect(out.sources).toEqual([])
  await registerIssue(ctx, {
    kind: '评测',
    run: copy.id,
    row: 'TR-03',
    ref: latest(copy.rows[0])!.id,
  })
  const { current, previous } = await readReport(ctx, 'copy', 'part')
  expect(compare(current, previous).map((l) => l.change)).toEqual(['新增失败', '不可比'])
  const scope = { faultType: '引用不符', result: '未通过', progress: '待处理' }
  expect(selectReport(current, previous, scope).entries.map((x) => x.id)).toEqual(['TR-03'])
  expect(exportReport(current, previous, scope).rows[0].question).toBe(sampleCases[2].question)
  expect(fetch).not.toHaveBeenCalled()
})
it('P29 科研题仅跑 B01 且可按稿别和题号下钻，旧对照缺题不合并', async () => {
  const settings = await setup('20')
  const run = await finish(await startTask(ctx, { ...settings, caseIds: ['B01'] }, 'b'))
  const { current } = await readReport(ctx, run.id)
  for (const edition of ['正式版', '预印本', '撤回声明']) {
    const view = selectReport(current, undefined, { edition, search: 'b01', metric: '原文落点' })
    expect(view.entries.map((x) => x.id)).toEqual(['B01', 'B01', 'B01'])
    expect(view.visible[0].item.question.id).toBe('B01')
  }
  expect(run.rows.map((r) => r.status)).toEqual(['通过'])
  const nodes = latest(run.rows[0])!.output!.trace.nodes
  for (const name of [
    '可用范围',
    '召回',
    '稿件对齐',
    '治理决定',
    '选证',
    '证据补齐',
    '引用绑定',
    '评分',
  ]) {
    const step = nodes.find((x) => x.name === name)
    expect(step?.input, name).toBeTruthy()
    expect(step?.ms, name).toBeGreaterThanOrEqual(0)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('P30 取消与未完成只报进度，失败保留在计划分母，筛选和导出同步', async () => {
  const s = await setup('20')
  const run = await startTask(ctx, s, 'progress')
  await stepTask(ctx, run.id, run.revision)
  const { current } = await readReport(ctx, run.id)
  for (const state of ['运行中', '已取消', '已暂停', '待评审', '已完成'] as const) {
    current.task.state = state
    const exported = exportReport(current, undefined, {})
    expect(exported.metrics).toEqual([])
    expect(exported.progress).toMatchObject({ done: 1, planned: 20, complete: false })
  }
  const done = await finish(await getTask(ctx, run.id))
  const completed = { ...current, task: done }
  done.rows[1] = { id: 'A02', status: '失败', attempts: [] }
  const report = exportReport(completed, undefined, { metric: '执行失败', part: '命中' })
  expect(report.progress).toMatchObject({ failed: 1, planned: 20, complete: true })
  expect(report.metrics[0].ratio).toBe('18/20')
  expect(report.objects).toEqual([{ id: 'A02', label: 'A02', hit: true }])
  expect(report.rows.map((x) => x.id)).toEqual(['A02'])
})
it('P30 只按有要求且可判定的题计错稿，缺引、无法验证和多链接按各自对象计数', async () => {
  const run = await finish(await startTask(ctx, await setup('20'), 'checks'))
  const { current } = await readReport(ctx, run.id)
  function output(id: string) {
    return latest(current.task.rows.find((v) => v.id === id)!)!.output!
  }
  const ratio = (metric: string, search = '') =>
    selectReport(current, undefined, { metric, search }).active!.ratio
  expect(ratio('版本不符')).toBe('0/18')
  expect(ratio('版本不符', 'X01')).toBe('不适用')
  expect(ratio('差异漏报', 'A01')).toBe('0/1')
  expect(ratio('差异误报', 'A01')).toBe('不适用')
  output('A03').sources = []
  const unresolved = output('A04').paper!.verification!.checks[0]
  unresolved.error = '无法验证'
  expect(ratio('缺引', 'A03')).toBe('1/1')
  expect(ratio('原文落点', 'A03')).toBe('不适用')
  expect(ratio('引用正确', 'A03')).toBe('0/1')
  expect(ratio('无法验证', 'A04')).toBe('1/1')
  expect(ratio('引用正确', 'A04')).toBe('0/1')
  expect(ratio('原文落点', 'A04')).toBe('0/1')
  for (const x of output('B01').paper!.verification!.checks.slice(0, 2)) {
    x.foreign = true
    x.error = '实际目标错'
  }
  expect(ratio('版本不符')).toBe('1/16')
  expect(ratio('引用正确', 'B01')).toBe('1/3')
  expect(ratio('原文落点', 'B01')).toBe('1/3')
  output('A05').sources.pop()
  expect(ratio('引用正确', 'A05')).toBe('1/2')
  expect(ratio('原文落点', 'A05')).toBe('2/2')
  output('A05').paper!.difference = 'method'
  output('B01').paper!.difference = 'none'
  output('B01').trace.restored = ['E1', 'E2']
  output('B03').paper!.verification!.missedWithdrawal = true
  expect(ratio('系统补齐')).toBe('2 次')
  expect(ratio('差异误报')).toBe('1/3')
  expect(ratio('差异漏报')).toBe('1/6')
  expect(ratio('漏报撤回', 'B03')).toBe('1/1')
})

it('P31 T07 只换 E1，登记去重、关联变更、原配置单题复测和重开，失败原件保持只读', async () => {
  const s = await setup('20')
  const base = await finish(await startTask(ctx, { ...s, caseIds: ['B01'] }, 'original'))
  const origin = point(base, 'B01')
  await expect(createCitationExercise(ctx, base.id, 'stale')).rejects.toThrow()
  const failed = await createCitationExercise(ctx, base.id, origin.ref)
  const p = latest(failed.rows[0])!.output!
  expect(p.sources.map((x) => x.page)).toEqual([12, 12, 1])
  expect(p.text).toBe(latest(base.rows[0])!.output!.text)
  expect(p.paper?.verification?.checks.map((x) => x.error)).toEqual([
    '跨稿件错引',
    undefined,
    undefined,
  ])
  expect(failed.rows[0].status).toBe('未通过')
  expect(latest(failed.rows[0])!.checks.检索).toBe(true)
  const { current, previous } = await readReport(ctx, failed.id, base.id)
  expect(executionDifference(compare(current, previous)[0])).toContain('引用绑定')
  expect(selectReport(current, previous, { faultType: '检索未命中' }).entries).toHaveLength(0)
  await expect(
    updateTask(ctx, failed.id, failed.revision, { op: '重试', id: 'B01' }),
  ).rejects.toThrow('锁定')
  const source = point(failed, 'B01')
  const id = await registerIssue(ctx, source)
  expect(await registerIssue(ctx, source)).toBe(id)
  const original = await detail(id)
  expect(original.issue.responsibility).toBe('引用定位')
  expect(original.issue.baseline?.run).toBe(base.id)
  expect(original.info.initial?.matches).toBe(3)
  expect(original.info.failed?.matches).toBe(2)
  await doIssue(id, { op: '变更', kind: '模拟注入', note: '恢复正式版原行' })
  await expect(doIssue(id, close)).rejects.toThrow('三条引用')
  const issue = await doIssue(id, { op: '验证' })
  await expect(doIssue(id, close)).rejects.toThrow('三条引用')
  const abandoned = await getTask(ctx, issue.retest!.run)
  await updateTask(ctx, abandoned.id, abandoned.revision, { op: '取消' })
  await expect(doIssue(id, close)).rejects.toThrow('三条引用')
  const next = await doIssue(id, { op: '验证' })
  const run = await finish(await getTask(ctx, next.retest!.run))
  expect(run.target).toEqual(base.target)
  expect(run.rules).toEqual(base.rules)
  expect(latest(run.rows[0])?.output?.trace.id).not.toBe(p.trace.id)
  expect((await detail(id)).retest?.summary.matches).toBe(3)
  expect((await doIssue(id, close)).outcome).toBe('模拟恢复')
  expect((await getTask(ctx, run.id)).sealed).toBe(true)
  const tracked = async () => (await readReport(ctx, run.id)).current.tracking?.[0]
  expect(await tracked()).toMatchObject({ state: '已关闭', related: id })
  await doIssue(id, { op: '重开', note: '重新核查原图' })
  expect((await detail(id)).issue.retest).toBeUndefined()
  expect(await tracked()).toMatchObject({ state: '待处理', related: id })
  expect(await getTask(ctx, base.id)).toEqual(base)
  expect(await getTask(ctx, failed.id)).toEqual(failed)
  const { readUsage } = await import('../../src/application/service')
  const usage = await readUsage(ctx, '本地记录')
  expect(usage.activity.map((v) => v.kind).sort()).toEqual(
    ['本地核验', '本地核验', '模拟故障'].sort(),
  )
  expect(usage.rows).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})
