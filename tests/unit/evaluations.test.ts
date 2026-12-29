import { archiveBatches, readReport } from '../../src/application/evaluations'
import {
  selectReport,
  exportReport,
  changes,
  delta,
  executionDifference,
  compare,
} from '../../src/domain/evaluationReport'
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
  const confirmed = vi.mocked(fetch).mock.calls.length - 1
  const recorded = () => calls(m, 'a', '本地记录').rows.filter((c) => c.origin === '评测')
  expect(recorded()).toHaveLength(confirmed)
  vi.mocked(fetch).mockClear()
  expect((await finish(replay)).rows[0].status).toBe('失败')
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
    '0/70',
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
    selectReport(current, undefined, { search: '不存在' }).cards.every((c) => c.ratio === '未测'),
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
it('P21 保存科研批次不重跑历史，缺失明细显示未测，六个注入只改副本', async () => {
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
  expect(selectReport(current, undefined, {}).cards[2].ratio).toBe('未测')
  expect(current.task.rows[0].attempts[0].output?.trace).toBeUndefined()
  expect(injections).toHaveLength(6)
  for (const f of injections) {
    expect(f.copy.claims).not.toEqual(f.original.claims)
    expect(f.actual).toEqual([f.expected])
  }
  expect(fetch).not.toHaveBeenCalled()
})
