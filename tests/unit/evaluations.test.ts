import { readRetrieval } from '../../src/application/readRetrieval'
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
  const [original, retry] = next.rows[0].attempts
  expect(await readRetrieval(ctx, original.id, 1)).toMatchObject({
    state: '完成',
    detail: { attempt: 1 },
  })
  expect(await readRetrieval(ctx, retry.id, 1)).toMatchObject({
    state: '完成',
    detail: { attempt: 2, retryOf: original.id },
  })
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
  const { reconcile } = await import('../../src/domain/receipts')
  const { normalize } = await import('../../src/domain/consumption')
  const ledger = reconcile(
    normalize(usage.rows, '', '9999'),
    usage.activity,
    usage.duplicates,
    '',
    '9999',
  )
  expect(ledger.matched).toHaveLength(confirmed)
  expect(ledger.issues).toEqual([])
  m.paperDebugCalls!.push(structuredClone(m.paperDebugCalls![0]))
  expect((await readUsage(ctx, '本地记录')).duplicates).toHaveLength(1)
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

it('P42 通用库只检索，回放判分使用原尝试，版本和规则各自冻结', async () => {
  const s = await setup()
  const target = (await workspace(ctx)).targets.find((x) => !x.app && x.library === 'A')!
  const params: Settings = { ...s, target, mode: '知识调试', rules: ['检索'], retrievalOnly: true }
  await expect(startTask(ctx, { ...params, rules: ['回答'] }, 'bad')).rejects.toThrow('仅核对')
  const run = await finish(await startTask(ctx, params, 'lookup'))
  expect(run.frozen).toMatchObject({
    object: '通用库检索',
    operation: '重新执行',
    standard: s.dataset,
    actor: 'a',
  })
  expect(run.rows.map((r) => r.status)).toEqual(['通过', '通过', '通过'])
  for (const row of run.rows) {
    const a = latest(row)!
    expect(a.checks).toEqual({ 检索: true })
    expect(a.output).toMatchObject({ text: '', sources: [] })
    expect(a.output?.retrieved.length).toBeGreaterThan(0)
  }
  const copy = await finish(
    await startTask(ctx, { ...params, mode: '回放评分', source: 'lookup' }, 'repeat'),
  )
  expect(copy.frozen?.operation).toBe('重新判分')
  expect(copy.sourceAttempts).toEqual(run.rows.map((r) => latest(r)?.id))
  expect(await getTask(ctx, run.id)).toEqual(run)
  expect(fetch).not.toHaveBeenCalled()
})
it('P42 目标配置变更拒绝沿用旧表单，历史报告保留执行时配置', async () => {
  const s = await setup()
  const run = await finish(await startTask(ctx, s, 'snapshot'))
  const config = agents(m).find((x) => x.id === s.target.app)!.versions[s.target.version - 1].config
  const before = config.recall
  config.recall++
  await expect(startTask(ctx, s, 'stale')).rejects.toThrow('变化')
  const report = await readReport(ctx, run.id)
  expect(report.current.task.target.config?.recall).toBe(before)
  expect(report.current.task.frozen?.object).toBe('已发布智能体')
  expect(report.current.task.target.config).not.toHaveProperty('prompt')
})
it('P42 只读样例不写任务、题集或模型用量，回归与模拟独立展示', async () => {
  const before = await workspace(ctx)
  const { examples } = await import('../../src/domain/evaluationExamples')
  for (const code of ['archive11', 'base', 'final']) {
    expect(examples[code]).toHaveLength(70)
    expect(examples[code].filter((x) => x.status === '通过')).toHaveLength(69)
  }
  expect(examples.archive11.find((x) => x.status === '未通过')?.id).toBe('A01')
  expect(examples.design).toHaveLength(8)
  expect(examples.design[0].answer).toEqual(examples.design[1].answer)
  expect(examples.design[0].notes).not.toEqual(examples.design[1].notes)
  expect(await workspace(ctx)).toEqual(before)
  expect(fetch).not.toHaveBeenCalled()
})

it('P43 真实科研任务按需读取，回放不产生第二条检索，撤权与旧日志均不补写', async () => {
  const s = { ...(await setup('20')), caseIds: ['B01'] }
  const source = await finish(await startTask(ctx, s, 'p43'))
  const out = latest(source.rows[0])!.output!
  const t = out.trace
  const snapshot = await readRetrieval(ctx, t.id, t.retrievalVersion)
  expect(snapshot.state).toBe('完成')
  if (!('detail' in snapshot)) throw Error(snapshot.state)
  const { nodes, evidence } = snapshot.detail
  expect(nodes).toHaveLength(8)
  const formal = nodes[7].output.find((x) => evidence[x.id].edition === '正式版')!
  expect(nodes.slice(3).every((n) => n.output.some((x) => x.id === formal.id))).toBe(true)
  expect(nodes[3].output.length).toBeGreaterThan(nodes[7].output.length)
  const crp = nodes[6].excluded.find(
    (x) => evidence[x.id].edition === '正式版' && evidence[x.id].endpoint?.includes('CRP'),
  )!
  expect(crp.reason).toContain('研究终点')
  expect(evidence[crp.id].page).toBe(evidence[formal.id].page)
  expect(evidence[crp.id].anchorStart).not.toBe(evidence[formal.id].anchorStart)
  expect(nodes[0].fields.题集).toBe(source.dataset)
  expect(JSON.stringify(t)).not.toContain('研究排名')
  const replay = await finish(
    await startTask(ctx, { ...s, mode: '回放评分', source: source.id }, 'p43-replay'),
  )
  const next = latest(replay.rows[0])!.output!
  expect(next.trace).toEqual(t)
  const checks = await readRetrieval(ctx, next.checksTrace!.id, 1)
  expect(checks).toMatchObject({ state: '完成', detail: { original: t.id } })
  expect('detail' in checks && checks.detail.nodes.every((n) => n.state === '跳过')).toBe(true)
  expect(await readRetrieval(ctx, t.id)).toEqual({ state: '未采集' })
  expect(await readRetrieval(ctx, 'interrupted', 1)).toEqual({ state: '采集不完整' })
  expect(fetch).not.toHaveBeenCalled()
  m.knowledge.accessRevision++
  expect(await readRetrieval(ctx, t.id, 1)).toEqual({ state: '无权查看' })
  expect(await readRetrieval(ctx, next.checksTrace!.id, 1)).toEqual({ state: '无权查看' })
})
it('P43 真实空检索与未执行分开，普通库调试只查检索时不生成上下文', async () => {
  const s = await setup()
  const target = (await workspace(ctx)).targets.find((x) => !x.app && x.library === 'A')!
  const d = await publishSet(ctx, {
    name: '零命中',
    library: 'A',
    rows: [{ id: 'blank', question: '无匹配条目的独立测试', expected: '无', evidence: 'X@1' }],
  })
  const task = await finish(
    await startTask(
      ctx,
      {
        ...s,
        target,
        mode: '知识调试',
        dataset: datasetKey(d),
        retrievalOnly: true,
        rules: ['检索'],
      },
      'p43-empty',
    ),
  )
  const trace = latest(task.rows[0])!.output!.trace
  const v = await readRetrieval(ctx, trace.id, trace.retrievalVersion)
  if (!('detail' in v)) throw Error(v.state)
  expect(v.detail.nodes[3]).toMatchObject({ state: '完成', output: [] })
  expect(v.detail.nodes[7]).toMatchObject({ state: '跳过' })
})

it.each(['QuotaExceededError', 'AbortError'])(
  'P43 附加快照写入 %s 时原任务独立完成，旧记录不补写',
  async (name) => {
    const s = await setup()
    const detail = vi
      .spyOn(db, 'appendDetail')
      .mockRejectedValueOnce(new DOMException('中断', name))
    const task = await finish(await startTask(ctx, { ...s, caseIds: ['TR-01'] }, 'no-save'))
    const a = latest(task.rows[0])!
    expect(task.rows[0].status).toBe('通过')
    expect(await readRetrieval(ctx, a.id, a.output!.trace.retrievalVersion)).toEqual({
      state: '采集不完整',
    })
    expect(await getTask(ctx, 'no-save')).toEqual(task)
    expect(detail).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  },
)
it('P43 同一库跨会话撤权后不能调阅未被引用的候选，旧题集和回答仍按各自规则读取', async () => {
  const s = await setup()
  const task = await finish(await startTask(ctx, s, 'guard'))
  const a = latest(task.rows[0])!
  const otherTab = { ...ctx }
  const previous = await readRetrieval(ctx, a.id, 1)
  expect(previous.state).toBe('完成')
  m.directory!.changes.a = (m.directory!.changes.a ?? 0) + 1
  expect(await readRetrieval(otherTab, a.id, 1)).toEqual({ state: '无权查看' })
})

async function delivery(id: string) {
  const r = await readRetrieval(ctx, id, 1)
  if (!('detail' in r) || !r.detail.generation) throw Error('生成快照不可用 ' + r.state)
  return r.detail.generation
}
it('P44 A01 冻结原判、补标和 E4 第 21 页可分别核对，B01 链路与原答回放独立', async () => {
  const s = await setup('20')
  const task = await finish(await startTask(ctx, { ...s, caseIds: ['A01', 'B01'] }, 'p44'))
  const [a, b] = task.rows.map((r) => latest(r)!)
  const first = await delivery(a.id)
  expect(a.output?.trace.nodes.find((n) => n.name === '评分')?.state).toBe('完成')
  expect(first.nodes[13]).toMatchObject({ state: '完成', fields: { 样本原判: '未通过' } })
  expect(first.grade?.supplement).toMatchObject({ revision: 'P12.1', claim: 'E4' })
  expect(first.bindings?.find((x) => x.claim === 'E4')).toMatchObject({
    expected: '冻结标注未收录',
    actual: expect.stringContaining('第 21 页'),
  })
  expect(first.grade?.assertions.find((x) => x.name === '观点 E4')).toMatchObject({
    verdict: '未通过',
    denominator: 1,
  })
  expect(first.raw).toContain('0.62')
  expect(first.final).toBe(a.output?.text)
  expect(first.nodes[9]?.fields.请求编号).toBeUndefined()
  expect(first.nodes[10]?.fields.实际用量).toBeUndefined()
  const original = await delivery(b.id)
  expect(original.grade?.metrics.map((x) => [x.hit, x.total, x.unknown])).toEqual(
    Array(5).fill([3, 3, 0]),
  )
  const replay = await finish(
    await startTask(ctx, { ...s, mode: '回放评分', caseIds: ['B01'], source: 'p44' }, 'repeat44'),
  )
  const res = latest(replay.rows[0])!
  expect(res.output?.checksTrace?.parent).toBe(b.id)
  const copy = await delivery(res.id)
  expect(copy.nodes[9]?.state).toBe('跳过')
  expect(copy.grade?.metrics).toEqual(original.grade?.metrics)
  expect(await delivery(b.id)).toEqual(original)
  expect(fetch).not.toHaveBeenCalled()
})
it('P44 调用只审核证据，模型原选、系统恢复和实际用量独立记录，不落任意响应', async () => {
  const s = await setup('20')
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      model: 'fixture',
      order: ['E2'],
      focus: 'method',
      finish: 'stop',
      tokens: 23,
      private: 'private-marker',
    }),
  )
  const task = await finish(
    await startTask(ctx, { ...s, caseIds: ['B01'], remote: true }, 'audit44', true),
  )
  const a = latest(task.rows[0])!
  const g = await delivery(a.id)
  expect(g.nodes[9]?.fields.请求编号).toBe(a.output?.trace.request?.id)
  expect(g.nodes[10]?.fields).toMatchObject({ 实际用量: 23, 模型原选: ['E2'], 结束原因: 'stop' })
  expect(g.nodes[11]?.fields.系统补齐).toEqual(['E1', 'E3'])
  expect(g.final).toBe(a.output?.text)
  expect(JSON.stringify(g)).not.toContain('private-marker')
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('P44 评分异常保留交付，重试只新增判分执行，旧尝试及请求用量不变', async () => {
  const s = await setup('20')
  const ev = await import('../../src/domain/evaluations')
  vi.spyOn(ev, 'scoreCase').mockImplementationOnce(() => {
    throw Error('private-evaluator-message')
  })
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ model: 'fixture', order: ['E1', 'E2', 'E3'] }),
  )
  const t = await finish(
    await startTask(ctx, { ...s, caseIds: ['B01'], remote: true }, 'retry44', true),
  )
  expect(t.state).toBe('待评审')
  const a = latest(t.rows[0])!
  expect(a.scoreError).toBe('SCORING_ERROR')
  expect(a.output!.text).toContain('0.112')
  expect((await delivery(a.id)).nodes[13]?.state).toBe('失败')
  await expect(
    updateTask(ctx, t.id, t.revision, { op: '评审', id: 'B01', note: '跳过', pass: true }),
  ).rejects.toThrow()
  const result = await finish(
    await updateTask(ctx, t.id, t.revision, { op: '重试评分', id: 'B01' }),
  )
  const [old, n] = result.rows[0].attempts
  expect(old).toEqual(a)
  expect(result.rows[0].status).toBe('通过')
  expect(n.output?.text).toBe(a.output!.text)
  expect(n.output?.trace.id).toBe(a.id)
  expect(n.output?.checksTrace?.parent).toBe(a.id)
  expect((await delivery(n.id)).nodes[13]?.state).toBe('完成')
  expect(fetch).toHaveBeenCalledTimes(1)
  await expect(updateTask(ctx, t.id, t.revision, { op: '重试评分', id: 'B01' })).rejects.toThrow()
})
it('P44 人工评审异步追加，不擦除待评审时的原始断言', async () => {
  const s = await setup()
  const t = await finish(
    await startTask(ctx, { ...s, rules: ['回答', '人工评审'], caseIds: ['TR-01'] }, 'manual44'),
  )
  const a = latest(t.rows[0])!
  const initial = await delivery(a.id)
  expect(initial.grade?.result).toBe('待评审')
  await updateTask(ctx, t.id, t.revision, { op: '评审', id: 'TR-01', pass: true, note: '复核通过' })
  const after = await delivery(a.id)
  expect(after.grade).toEqual(initial.grade)
  expect(after.reviews).toMatchObject([{ by: 'a', pass: true, note: '复核通过' }])
})
it('P44 模拟只移除落点，原始召回、观点支持保持原状，链接命中归零', async () => {
  const s = { ...(await setup('20')), caseIds: ['B01'] }
  const t = await finish(await startTask(ctx, s, 'base44'))
  const copy = await finish(
    await startTask(ctx, { ...s, mode: '模拟注入', inject: 'B01', source: t.id }, 'fault44'),
  )
  const g = await delivery(latest(copy.rows[0])!.id)
  expect(g.grade?.metrics.map((x) => x.hit)).toEqual([3, 3, 3, 3, 0])
  expect(g.bindings?.every((x) => x.error === '缺引')).toBe(true)
  const ex = await createCitationExercise(ctx, t.id, latest(t.rows[0])!.id)
  const e = await delivery(latest(ex.rows[0])!.id)
  expect(e.bindings?.[0].error).toBe('跨稿件错引')
  expect(e.grade?.metrics.map((x) => x.hit)).toEqual([3, 3, 3, 3, 2])
  expect(e.grade?.metrics.map((x) => x.total)).toEqual([3, 3, 3, 3, 3])
  expect(await getTask(ctx, t.id)).toEqual(t)
})

import { diagnose } from '../../src/domain/diagnosis'
import { diagnosisTask, replay } from '../../src/domain/diagnosisLab'
async function logged(id: string) {
  const r = await readRetrieval(ctx, id, 1)
  if (r.state !== '完成') throw Error('无完整证据')
  return r.detail
}
async function diagnosisBase() {
  const s = await setup('20')
  const task = await finish(await startTask(ctx, { ...s, caseIds: ['B01'] }, 'isolation45'))
  return logged(latest(task.rows[0])!.id)
}
it('P45 仅根据可见记录诊断，八个回放与扰动副本，预期结果只用于断言', async () => {
  const base = await diagnosisBase(),
    stored = structuredClone(base)
  const samples = diagnosisTask(base)
  expect(samples[0].snapshot.generation?.final).toBe(samples[1].snapshot.generation?.final)
  for (const mutate of [false, true]) {
    const results = samples.map(({ snapshot }) => {
      const s = structuredClone(snapshot)
      if (mutate) {
        s.run = crypto.randomUUID()
        s.nodes[0].fields.原问 = '穿心莲在正式发表稿中的肺炎发生率差异有统计学意义吗？'
        s.nodes[2].fields.实际查询 = '穿心莲 肺炎发生率 正式版 显著性'
        const n = s.nodes[3]
        if (n.state === '完成') {
          const irrelevant = { ...n.output[0], id: 'unrelated' }
          s.evidence.unrelated = {
            ...s.evidence[n.output[0].id],
            metric: 'CRP',
            anchorStart: 999999,
          }
          n.output.reverse().unshift(irrelevant)
          n.fields.行数 = n.output.length
          s.nodes[4].input = n.output.map((x) => x.id)
        }
      }
      return diagnose(s)
    })
    expect(results.map((r) => r.findings.map((f) => f.first ?? f.range))).toEqual([
      [4],
      [7],
      [10],
      [12],
      [[4, 8]],
      [6],
      [8],
      [],
    ])
    expect(results[2].findings[0].missed).toBe(11)
    expect(results[4].status).toBe('记录不足')
    expect(results[7].status).toBe('正常')
  }
  expect(base).toEqual(stored)
  expect(await logged(base.run)).toEqual(base)
  expect(fetch).not.toHaveBeenCalled()
})
it('P45 原评测中的标注争议与正常任务分开，缺日志、语义变更、多变量不定责', async () => {
  const s = await setup('20')
  const task = await finish(await startTask(ctx, { ...s, caseIds: ['A01', 'B01'] }, 'actual45'))
  const [a, b] = await Promise.all(task.rows.map((r) => logged(latest(r)!.id)))
  expect(diagnose(a).findings.map((f) => [f.kind, f.first])).toEqual([['标注争议', 13]])
  expect(diagnose(b).status).toBe('正常')
  const incomplete = structuredClone(b)
  delete incomplete.generation!.nodes[9]!.fields.证据顺序
  expect(diagnose(incomplete).status).toBe('记录不足')
  expect(diagnose({ ...b, truncated: '超限' }).status).toBe('记录不足')
  expect(diagnose(b, ['版本', '指令']).status).toBe('记录不足')
  const copy = replay(b, { omit: true })
  copy.nodes[1].fields.主题 = 'crp'
  expect(diagnose(copy).findings[0].first).toBeUndefined()
  copy.nodes[0].fields.可见稿件 = []
  expect(diagnose(copy).findings[0].owner).toBeUndefined()
})

import { reviewDiagnosis } from '../../src/application/readRetrieval'
it('P45 复核在授权后追加，拒绝并发覆盖、空依据及撤权，原判只读', async () => {
  const base = await diagnosisBase()
  const first = {
    branch: 0,
    version: 0,
    decision: '接受建议',
    note: '复核已见原文',
    advice: '检查引用',
    sample: 'diag-v11/T04',
  }
  await expect(reviewDiagnosis(ctx, base.run, { ...first, note: ' ' })).rejects.toThrow()
  const h = await reviewDiagnosis(ctx, base.run, first)
  expect(h[0]).toMatchObject({ by: ctx.role, note: first.note })
  await expect(reviewDiagnosis(ctx, base.run, first)).rejects.toThrow('刷新')
  const next = await reviewDiagnosis(ctx, base.run, {
    ...first,
    decision: '记录不足',
    note: '需核验 token=private',
    advice: '重查落点',
    version: 1,
  })
  expect(next[0]).toEqual(h[0])
  expect(next[1].note).not.toContain('private')
  const r = await readRetrieval(ctx, base.run, 1)
  expect(r).toMatchObject({ assessment: { history: next }, detail: base })
  m.knowledge.accessRevision++
  expect(await readRetrieval(ctx, base.run, 1)).toEqual({ state: '无权查看' })
  await expect(reviewDiagnosis(ctx, base.run, { ...first, version: 2 })).rejects.toThrow()
})
it('P45 并行异常、漏拦截及已纠正分别保留，跨稿演练沿用原始检索快照', async () => {
  const base = await diagnosisBase()
  const current = structuredClone(base),
    g = current.generation!,
    original = structuredClone(g.nodes[10]!.fields.原始观点 as string[])
  const t = g.grade!.dependencies!
  const a = g.bindings![0],
    b = g.bindings![1]
  g.nodes[10]!.fields.原始观点 = original.map((x) =>
    x.replace('未达到统计显著性', '达到统计显著性'),
  )
  expect(diagnose(current)).toMatchObject({
    status: '正常',
    findings: [{ kind: '已纠正', first: 10 }],
  })
  a.statement = a.statement.replace('未达到统计显著性', '达到统计显著性')
  a.support = false
  b.link = false
  b.actual = '另一稿'
  for (const x of g.grade!.assertions) {
    if (
      (x.expected === t.find((v) => v.key === a.key)!.name && x.name === '观点支持') ||
      (x.expected === t.find((v) => v.key === b.key)!.name && x.name === '链接命中')
    )
      x.verdict = '未通过'
  }
  expect(diagnose(current).findings.map((x) => [x.first, x.missed])).toEqual([
    [10, 11],
    [12, undefined],
  ])
  g.nodes[10]!.fields.原始观点 = original
  expect(diagnose(current).findings.map((x) => x.first)).toEqual([11, 12])
  const ex = await createCitationExercise(ctx, 'isolation45', base.run)
  const read = await readRetrieval(ctx, latest(ex.rows[0])!.id, 1)
  expect(read).toMatchObject({ assessment: { diagnosis: { findings: [{ first: 12 }] } } })
})

import {
  defaultStep,
  diagnosisLabel,
  flowState,
  flowRows,
  flowSteps,
  evidenceCode,
  nodesFor,
} from '../../src/domain/traceProjection'

it('P46 报告根据证据定位首个异常，缺记录不推断，独立判断隐藏标签，回放不借用计时', async () => {
  const task = await finish(
    await startTask(ctx, { ...(await setup('20')), caseIds: ['A01', 'B01'] }, 'report46'),
  )
  const [a, b] = await Promise.all(task.rows.map((r) => logged(latest(r)!.id)))
  const trace = latest(task.rows[1])!.output!.trace
  const samples = diagnosisTask(b).map((x) => x.snapshot)
  expect(samples.map((s) => defaultStep(diagnose(s)))).toEqual([4, 7, 10, 12, 4, 6, 8, 13])
  for (const snapshot of [a, b, ...samples]) {
    const review = nodesFor(trace, { snapshot, blind: true, replay: true })
    expect(JSON.stringify(review)).not.toMatch(/\b[AB]01\b|题号|任务 ID|诊断依据|P12\.1/)
    expect(review[0].input).toBe(snapshot.nodes[0].fields.原问)
  }
  expect(diagnosisLabel(diagnose(a))).toBe('待复核')
  expect(defaultStep(diagnose(a))).toBe(13)
  expect(diagnosisLabel(diagnose(b))).toBe('无异常')
  const s = samples[1],
    id = s.generation!.grade!.dependencies![0].ids[0]
  expect(evidenceCode(s, id)).toBe('J')
  expect(flowSteps.map((n) => flowState(s, n, id).split(' ')[0])).toEqual([
    '命中',
    '保留',
    '保留',
    '排除',
    '—',
  ])
  expect(flowRows(s, 7).find((r) => r.id === id)).toMatchObject({
    rejected: true,
    row: { reason: expect.stringContaining('白名单') },
  })
  expect(samples[3].generation?.bindings?.[0]).toMatchObject({
    declared: expect.stringContaining('第 3 页'),
    actual: expect.stringContaining('第 12 页'),
  })
  for (const snapshot of samples) {
    const view = { snapshot, diagnosis: diagnose(snapshot), replay: true, blind: false }
    const visible = nodesFor(trace, view)
    expect(visible).toHaveLength(13)
    expect(visible.every((x) => x.ms === undefined && x.started === undefined)).toBe(true)
    if (snapshot === samples[4]) expect(visible[3].state).toBe('缺记录')
    if (snapshot === s) expect(visible[6].flag).toBe('偏差')
    expect(nodesFor(trace, { ...view, blind: true }).every((x) => !x.flag && !x.why)).toBe(true)
  }
  expect(await logged(b.run)).toEqual(b)
  expect(fetch).not.toHaveBeenCalled()
})

it('P46 普通库尊重实际依赖和跳过步骤，旧执行仅按原记录展示', async () => {
  const task = await finish(await startTask(ctx, await setup(), 'ordinary46'))
  const trace = latest(task.rows[0])!.output!.trace
  const snapshot = await logged(trace.id)
  const view = { blind: false, replay: false }
  const steps = nodesFor(trace, { ...view, snapshot })
  expect(steps[5].state).toBe('跳过')
  expect(steps[6].parents).toEqual([5])
  expect(steps[3].ms).toBe(snapshot.nodes[3].ms)
  expect(nodesFor(trace, view).map((n) => n.title)).toEqual(trace.nodes.map((n) => n.name))
  expect(fetch).not.toHaveBeenCalled()
})

import type { ReviewInput as TrialInput } from '../../src/domain/issueReview'
async function drill47() {
  const s = await setup('20')
  const run = await finish(await startTask(ctx, { ...s, caseIds: ['B01'] }, 'lab47'))
  const source = (n: number): Origin => ({
    kind: '评测',
    run: run.id,
    row: 'diag-v11/T0' + n,
    ref: latest(run.rows[0])!.id,
  })
  return { source, run }
}
function test47(
  id: string,
  changes: TrialInput['changes'],
  standard: TrialInput['standard'] = 'S1',
  action: TrialInput['action'] = '修改后复测',
) {
  return doIssue(id, {
    op: '对照执行',
    input: { action, changes, standard },
    note: '检查证据和引用',
  })
}
const check47 = { op: '相关回归', note: '核对同模板和同规则' } as const
it('P47 T02 变更标准、重建对照、失败、联合变更、回归验收、重开及回执冲突', async () => {
  const { source, run } = await drill47()
  const old = await logged(source(2).ref)
  const id = await registerIssue(ctx, source(2))
  expect(await registerIssue(ctx, source(2))).toBe(id)
  await expect(registerIssue(ctx, source(8))).rejects.toThrow()
  expect((await detail(id)).issue.drill?.original.deviation).toMatch(/N07/)
  for (const kind of ['原答复核', '重新判分', '重新执行'] as const) {
    await test47(id, [], 'S1', kind)
    await expect(doIssue(id, close)).rejects.toThrow('修改后复测')
  }
  const diff = await test47(id, ['allow'], 'S2')
  expect(diff.drill?.runs.at(-1)?.status).toBe('不可直接比较')
  await expect(doIssue(id, close)).rejects.toThrow('不可直接比较')
  await test47(id, [], 'S2', '重建对照')
  await expect(doIssue(id, close)).rejects.toThrow()
  const bad = await test47(id, ['budget'], 'S2')
  expect(bad.drill?.runs.at(-1)?.status).toBe('仍失败')
  await expect(doIssue(id, close)).rejects.toThrow('尚未通过')
  const ok = await test47(id, ['allow', 'budget'], 'S2')
  expect(ok.drill?.runs.at(-1)?.status).toBe('复测通过')
  await expect(doIssue(id, close)).rejects.toThrow('回归')
  const checked = await doIssue(id, check47)
  expect(checked.drill!.runs.at(-1)!.regression).toEqual({ total: 8, risks: [] })
  const both = await Promise.allSettled([
    actIssue(ctx, id, checked.revision, close),
    actIssue(ctx, id, checked.revision, close),
  ])
  expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
  const closed = await detail(id)
  expect(closed.audited).toBe(true)
  expect(closed.issue.outcome).toBe('演练已验收')
  const again = await doIssue(id, { op: '重开', note: '重现异常' })
  expect(again.drill?.accepted).toBeUndefined()
  await expect(doIssue(id, close)).rejects.toThrow('另起执行')
  expect(new Set(again.drill!.runs.map((x) => x.id)).size).toBe(7)
  expect(await logged(source(2).ref)).toEqual(old)
  expect(await getTask(ctx, run.id)).toEqual(run)
  expect((await readReport(ctx, run.id)).current.tracking?.[0].state).toBe('未登记')
  await db.transact('readwrite', async (m, t) => {
    await t('meta').put({ token: 'wrong' }, [m.epoch, 'issue-acceptance-v1', id])
  })
  expect((await detail(id)).audited).toBe(false)
  await expect(doIssue(id, close)).rejects.toThrow('回执')
  expect(fetch).not.toHaveBeenCalled()
})
it('P47 T05 补采保留原缺口，T04 先隔离风险，不允许绕行旧命令', async () => {
  const { source } = await drill47()
  const gap = await registerIssue(ctx, source(5))
  const bad = await registerIssue(ctx, source(4))
  expect(gap).not.toBe(bad)
  await expect(doIssue(bad, { op: '验证' })).rejects.toThrow('隔离演练')
  await expect(test47(bad, ['link'])).rejects.toThrow('隔离高风险')
  await doIssue(bad, { op: '隔离风险', note: '限制为授权正式版' })
  await test47(bad, ['link'])
  await doIssue(bad, check47)
  await doIssue(bad, close)
  const before = (await detail(gap)).issue.drill!.original
  const fixed = await test47(gap, ['hide'])
  expect(fixed.drill!.runs[0]).toMatchObject({
    complete: true,
    score: '未通过',
    status: '补采完成',
  })
  await doIssue(gap, check47)
  const done = await doIssue(gap, close)
  expect(done.outcome).toBe('仅补采已验收')
  expect(done.drill!.original).toEqual(before)
  expect(before.complete).toBe(false)
  m.knowledge.accessRevision++
  await expect(detail(gap)).rejects.toThrow('权限')
})

import { checkPaperHold, syncPaperHold, type Ask } from '../../src/application/paperQuestions'
import { regression } from '../../src/domain/issues'
it('P47 演练不影响问答，正式隔离仅限制相关应用与研究；标记处置不能绕过高风险回归', async () => {
  const { run, source } = await drill47()
  const id = await registerIssue(ctx, source(4))
  const issue = await doIssue(id, { op: '隔离风险', note: '核查错引风险' })
  const answer = latest(run.rows[0])!.output!.paper!.answer!
  const q: Ask = {
    library: run.target.library,
    remote: false,
    question: '公开示例',
    agent: { id: run.target.app, version: run.target.version, thread: 'p47', channel: '站内' },
  }
  const ask = async (x: Ask) => checkPaperHold(m, x, answer)
  await expect(ask(q)).resolves.toBeUndefined()
  const formal = {
    ...issue,
    drill: undefined,
    affectedWork: answer.scope?.work,
    baseline: { run: run.id, by: ctx.role, passed: ['B01'] },
  }
  syncPaperHold(m, formal)
  await expect(ask(q)).rejects.toThrow('暂不提供结论')
  await expect(ask({ ...q, agent: { ...q.agent!, id: 'other' } })).resolves.toBeUndefined()
  syncPaperHold(m, { ...formal, outcome: '策略修订已验证' })
  await expect(ask(q)).resolves.toBeUndefined()
  const copy = structuredClone(run)
  latest(copy.rows[0])!.output!.paper!.wrongVersion = true
  formal.decisions[latest(copy.rows[0])!.id] = '已知悉'
  expect(regression(formal, run, copy, run).reason).toContain('新增高风险')
  copy.policy = 'S2'
  expect(regression(formal, run, copy, run).reason).toContain('不可直接比较')
})

it('P48 报告下载不带自由检索词，题面及逐项标签脱敏且原答不变', async () => {
  const run = await finish(await startTask(ctx, await setup(), 'mask48'))
  const { current } = await readReport(ctx, run.id)
  const sample = current.dataset.rows[0]
  sample.question =
    'P48标记：联系人 demo.user@example.invalid，手机号 13900000000，{"api_key":"TEST_VALUE_48"}'
  const before = structuredClone(current)
  const file = exportReport(current, undefined, { search: 'P48标记' })
  expect(file.rows).toHaveLength(1)
  expect(file.objects).toHaveLength(1)
  expect(file.scope.search).toBeUndefined()
  expect(JSON.stringify(file)).not.toMatch(/demo\.user|13900000000|TEST_VALUE_48/)
  expect(current).toEqual(before)
})

it('P48 报告查看、复制与导出仅审计获准动作，停用后旧标签无法重放', async () => {
  const run = await finish(await startTask(ctx, await setup(), 'access48'))
  const audit = () =>
    db.transact('readonly', async (_, t) => t('meta').get([m.epoch, 'report-access-v1', ctx.role]))
  const ops = ['查看', '复制', '导出'] as const
  for (const op of ops) await readReport(ctx, run.id, '', op)
  const records = await audit()
  expect(records).toEqual(
    ops.map((purpose) => ({ purpose, id: run.id, at: expect.any(Number), other: undefined })),
  )
  m.sessions.a.active = false
  for (const op of ops) await expect(readReport(ctx, run.id, '', op)).rejects.toThrow()
  await expect(getTask(ctx, run.id)).rejects.toThrow()
  expect(await audit()).toEqual(records)
})

it('P51 冻结报告、独立演练与人工判定按分支分离，重看不修改成绩', async () => {
  const { readGroup, reviewDiagnosis } = await import('../../src/application/readRetrieval')
  const { summarize, aggregate51 } = await import('../../src/domain/cohort')
  const s = await setup('20')
  const task = await finish(await startTask(ctx, { ...s, caseIds: ['A01', 'B01'] }, 'cohort51'))
  const report = await readReport(ctx, task.id)
  const items = selectReport(report.current, undefined, {}).visible.map((l) => l.now!)
  const reqs = items.map((i) => ({ id: i.attempt!.id, version: 1 }))
  const records = await readGroup(ctx, task.id, reqs)
  expect(records.map((r) => r.state)).toEqual(['完成', '完成'])
  const output = items.map((item, i) =>
    summarize({ id: item.row.id, status: item.row.status, item, read: records[i] }),
  )
  expect(output[0].groups.首个偏差[0]).toMatchObject({ group: '标注争议', step: 13 })
  expect(output[0].metrics.可定位率[0].bucket).toBe('未命中')
  expect(output[1].metrics.观点支持.every((x) => x.bucket === '分子')).toBe(true)
  expect(output[1].metrics.实际落点.every((x) => x.bucket === '分子')).toBe(true)
  const id = reqs[1].id
  const base = await logged(id)
  const samples = diagnosisTask(base)
  const build = async () => {
    const [r] = await readGroup(ctx, task.id, [reqs[1]])
    return aggregate51(
      samples.map((x) =>
        summarize({
          id: x.id,
          status: x.snapshot.generation!.grade!.result,
          sample: x.snapshot,
          read: r,
        }),
      ),
    )
  }
  const stats = await build()
  expect(stats.metrics.slice(0, 3).map((x) => [x.hit, x.total, x.unknown, x.excluded])).toEqual([
    [6, 7, 1, 0],
    [5, 6, 1, 1],
    [4, 5, 1, 2],
  ])
  expect(stats.metrics.slice(5).map((x) => [x.hit, x.total])).toEqual([
    [6, 7],
    [1, 8],
    [0, 0],
  ])
  expect(stats.groups[0].clusters).toHaveLength(7)
  expect(stats.metrics[0].units[4].bucket).toBe('未知')
  const input = {
    sample: samples[1].id,
    branch: 0,
    decision: '无异常',
    version: 0,
    note: '复核对照',
    advice: '',
  }
  await reviewDiagnosis(ctx, id, input)
  expect((await build()).metrics[7]).toMatchObject({ hit: 1, total: 1 })
  const [updated] = await readGroup(ctx, task.id, [reqs[1]])
  expect(
    summarize({ id: 'B01', read: updated, item: items[1], status: '通过' }).metrics.人工改判[0]
      .bucket,
  ).toBe('排除')
  await reviewDiagnosis(ctx, id, { ...input, decision: '接受建议', version: 1 })
  expect((await build()).metrics[7]).toMatchObject({ hit: 0, total: 1 })
  expect((await readReport(ctx, task.id)).current.task.rows).toEqual(task.rows)
  expect(fetch).not.toHaveBeenCalled()
})
