import { caseRecords } from '../../src/application/paperTracking'
import { diagnose, createTicket, advance } from '../../src/domain/paperAudit'
import { evidenceRow, checkRecord, checkOriginal, focusBox } from '../../src/domain/paperEvidence'
import { pageLines } from '../../src/domain/paperExtraction'
import { kbView } from '../../src/domain/knowledge'
import { libraryPath } from '../../src/domain/paperSources'
import { applyAgent } from '../../src/application/agents'
import {
  workspace,
  publishSet,
  startTask,
  stepTask,
  readReport,
} from '../../src/application/evaluations'
import { datasetKey, latest } from '../../src/domain/evaluations'
import { reviewAnswer } from '../../src/domain/paperReview'
import { askPaper, readPaperShelf, readAgentTurns } from '../../src/application/service'
import { publicFixture } from './presetFixture'
import * as db from '../../src/infra/database'
import { prepareDirectory } from '../../src/domain/directory'
import { beginBatch, nextTrial, readBatches } from '../../src/application/paperBench'
import { it, vi, expect } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import {
  bench,
  trialInput,
  injections,
  totals,
  judge,
  failedRow,
  editionId,
  type ReportRow,
} from '../../src/domain/paperBench'
import { planPaper, paperWorks, textOf, type Shelf } from '../../src/domain/paperQA'
import { consult } from '../../src/application/paperQuestions'
import { paperShelf } from '../../src/application/paperLinks'
import { applyDocument, processDue, type DocumentIntent } from '../../src/application/documents'
import { seed } from '../../src/domain/model'
import type { WriteTable } from '../../src/infra/database'
import { prepare } from '../../src/features/knowledge/prepare'
import { openPdf } from '../../src/infra/pdf'
import holdout from '../../docs/research/p6-holdout.json'
vi.mock('../../src/infra/pdf', () => ({ openPdf: vi.fn() }))
it('冻结的两批题、六种故障注入与失败分母', () => {
  expect(new Set(bench.map((c) => c.id)).size).toBe(70)
  expect(bench.reduce((n, c) => n + c.required.length, 0)).toBe(137)
  expect(injections.filter((i) => i.detected)).toHaveLength(6)
  expect(totals(bench.map((c) => failedRow(c, '失败', true)))).toMatchObject({
    n: 70,
    passed: 0,
    failed: 70,
    positive: 20,
    change: 0,
    covered: 0,
  })
})
async function ingest(
  names: string[],
  shared?: {
    m: ReturnType<typeof seed>
    table: WriteTable
    lib: ReturnType<typeof seed>['knowledge']['libraries'][number]
  },
) {
  const m = shared?.m ?? seed(),
    lib = shared?.lib ?? m.knowledge.libraries[0]
  lib.research = true
  const values = new Map<string, unknown>()
  const table =
    shared?.table ??
    (((name: string) => {
      const get = (key: unknown) => structuredClone(values.get(name + JSON.stringify(key)))
      const put = (value: unknown, key: unknown) =>
        values.set(name + JSON.stringify(key), structuredClone(value))
      const getAll = (prefix: unknown[]) =>
        [...values.entries()]
          .filter(([k]) => k.startsWith(name + JSON.stringify(prefix).slice(0, -1) + ','))
          .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
          .map(([, value]) => structuredClone(value))
      return { get, put, add: put, getAll }
    }) as unknown as WriteTable)
  const act = (intent: DocumentIntent) =>
    applyDocument(m, table, 'a', { library: lib.id, revision: lib.revision, intent })
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  for (const name of names) {
    const file = new File(
      [new Uint8Array(await readFile(process.env.AIS_P6_DIR + '/' + name))],
      name,
    )
    vi.mocked(openPdf).mockImplementationOnce((options) =>
      getDocument({ ...options, verbosity: 0 }),
    )
    const data = await prepare(file, undefined, true)
    await act({
      op: 'upload',
      parent: '0',
      files: [{ ...data, file, name, start: '', end: '', note: '', path: [] }],
    })
    for (let n = 1; n <= 6; n++) await processDue(m, table, Date.now() + 2000 * n)
  }
  const read = () => paperShelf(m, table, 'a', lib.id, 'a')
  return { act, read, lib, m, table }
}
async function ingestPublicPapers() {
  const state = await ingest([
    'medRxiv-21260085-v1.pdf',
    'PMC8686571.pdf',
    'aimr-0125.pdf',
    ...[1, 2, 3].map((n) => 'medRxiv-21259912-v' + n + '.pdf'),
  ])
  const start = await state.read()
  const id = (key: string) => start.editions.find((e) => editionId(e) === key)!.id
  for (const peer of ['B.notice.v2', 'B.pre.v3', 'B.journal'])
    await state.act({
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item: id('B.pre.v1'),
      other: id(peer),
      decision: 'link',
    })
  return { ...state, start, s: await state.read() }
}
function linkage(s: Shelf) {
  const groups = paperWorks(s).map((w) => w.editions.map(editionId))
  let tp = 0,
    fn = 0,
    fp = 0,
    tn = 0
  for (const [i, e] of s.editions.entries())
    for (const other of s.editions.slice(i + 1)) {
      const a = editionId(e),
        b = editionId(other)
      const paired = groups.some((g) => g.includes(a) && g.includes(b))
      if (a[0] === b[0]) {
        if (paired) tp++
        else fn++
      } else if (paired) fp++
      else tn++
    }
  return { tp, fn, fp, tn, groups }
}
const live = process.env.AIS_P6_LIVE === '1'
const origin = 'http://127.0.0.1:4382'
const transport: typeof fetch = (path, init) =>
  fetch(origin + path, { ...init, headers: { ...init?.headers, Origin: origin } })
async function record(key: string, data: unknown) {
  const dir = 'artifacts/p6/' + (live ? 'live' : 'local')
  await mkdir(dir, { recursive: true })
  await writeFile(dir + '/' + key + '.json', JSON.stringify(data, null, 2))
}
if (process.env.AIS_P6_DIR) {
  it('P25 T10 两个库独立上传相同 PDF，各自撤权后历史、原文、任务、统计、复制和导出隔离', async () => {
    const files = ['medRxiv-21260085-v1.pdf', 'PMC8686571.pdf']
    const { m, table, lib: first } = await ingest(files)
    const second = structuredClone(seed().knowledge.libraries[0])
    second.id = 'p25-second'
    second.name = '独立测试库'
    m.knowledge.libraries.push(second)
    await ingest(files, { m, table, lib: second })
    prepareDirectory(m)
    const { agentView } = await import('../../src/application/agentAnswers')
    const { operationView } = await import('../../src/application/operations')
    const ctx = {
      role: 'editor' as const,
      epoch: m.epoch,
      session: m.sessions.editor.revision,
      generation: m.directory!.changes.editor,
    }
    const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
    const pair = [first, second]
    const app = (id: string) => 't10-' + id
    const task = (id: string) => 'task-' + id
    const view = (id: string) => agentView(m, ctx.role).find((v) => v.id === app(id))!
    try {
      for (const l of pair) {
        l.grants.editor = 5
        applyAgent(m, ctx.role, { op: 'paperAssistant', id: app(l.id), library: l.id })
        const answer = await askPaper(ctx, {
          library: l.id,
          question: '四药联合能显著降低28天死亡率吗？',
          remote: false,
          agent: { id: app(l.id), thread: app(l.id), parent: '', channel: '站内', version: 1 },
        })
        expect(answer.facts.length).toBeGreaterThan(1)
        const set = await publishSet(ctx, {
          name: '独立回归-' + l.id,
          library: l.id,
          pack: '20',
          rows: [],
        })
        const target = (await workspace(ctx)).targets.find((t) => t.app === app(l.id))!
        const run = await startTask(
          ctx,
          {
            target,
            remote: false,
            rules: ['回答', '引用'],
            mode: '重新执行',
            dataset: datasetKey(set),
          },
          task(l.id),
        )
        await stepTask(ctx, run.id, run.revision)
        expect((await readReport(ctx, run.id)).target.library).toBe(l.id)
        expect(view(l.id).uses).toBe(1)
        const copy = (await readAgentTurns(ctx, app(l.id), 'copy'))[0]
        expect(copy.sources.length).toBeGreaterThan(1)
        expect(copy.answer).toBe(textOf(answer))
        expect(copy.paper?.delivery).toEqual(answer.delivery)
      }
      const initial = await workspace(ctx)
      expect(initial.tasks).toHaveLength(2)
      expect(operationView(m, ctx.role).rows.filter((r) => r.app.startsWith('t10-'))).toHaveLength(
        2,
      )
      for (const l of pair) {
        const other = pair.find((x) => x !== l)!
        l.grants.editor = 0
        m.knowledge.accessRevision++
        const scoped = await workspace(ctx)
        expect(scoped.tasks.map((t) => t.id)).toEqual([task(other.id)])
        expect(scoped.datasets.map((d) => d.library)).toEqual([other.id])
        expect(scoped.libraries.some((v) => v.id === l.id)).toBe(false)
        await expect(readReport(ctx, task(l.id))).rejects.toThrow()
        await expect(readPaperShelf(ctx, l.id, app(l.id))).rejects.toThrow()
        expect(view(l.id).turns).toHaveLength(0)
        expect(view(l.id).uses).toBe(0)
        expect(operationView(m, ctx.role).rows.some((r) => r.app === app(l.id))).toBe(false)
        for (const operation of ['copy', 'export'] as const) {
          expect(await readAgentTurns(ctx, app(l.id), operation)).toEqual([])
          expect(
            (await readAgentTurns(ctx, app(other.id), operation))[0].sources.every(
              (s) => s.library === other.id,
            ),
          ).toBe(true)
        }
        expect((await readReport(ctx, task(other.id))).target.library).toBe(other.id)
        l.grants.editor = 5
        m.knowledge.accessRevision++
        expect(view(l.id).turns).toHaveLength(1)
      }
    } finally {
      tx.mockRestore()
    }
  }, 30000)
  it('P18 两份真实 PDF 入库，调试、正式问答、评价及撤权后的历史隔离', async () => {
    const { lib, m, table } = await ingest(['medRxiv-21260085-v1.pdf', 'PMC8686571.pdf'])
    prepareDirectory(m)
    const { agentView } = await import('../../src/application/agentAnswers')
    const { operationView } = await import('../../src/application/operations')
    const id = 'paper-18'
    applyAgent(m, 'a', { op: 'paperAssistant', id, library: lib.id })
    const ctx = {
      role: 'a' as const,
      epoch: m.epoch,
      session: m.sessions.a.revision,
      generation: m.directory?.changes.a,
    }
    const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
    const app = () => agentView(m, 'a').find((a) => a.id === id)!
    const rows = () => operationView(m, 'a').rows.filter((r) => r.app === id)
    const prompt = { library: lib.id, question: '四药联合能显著降低28天死亡率吗？', remote: false }
    const agent = { id, thread: 'formal', version: 1, channel: '站内' as const, parent: '' }
    try {
      const shelf = await readPaperShelf(ctx, lib.id, id)
      expect(shelf.editions).toHaveLength(2)
      const debug = await askPaper(ctx, prompt)
      expect(debug.facts.length).toBeGreaterThan(1)
      expect(rows()).toHaveLength(0)
      expect(app().uses).toBe(0)
      const first = await askPaper(ctx, { ...prompt, agent })
      const { readRetrieval } = await import('../../src/application/readRetrieval')
      for (const result of [debug, first]) {
        const run = result.execution!
        const trace = await readRetrieval(ctx, run.id, run.retrievalVersion)
        if (!('detail' in trace)) throw Error(trace.state)
        expect(trace.detail.nodes[7].output.map((x) => x.claim)).toEqual(
          result.facts.map((f) => f.id),
        )
      }
      expect(reviewAnswer(shelf, first).heading).toBe('统计口径变化')
      const turn = app().turns[0]
      expect(
        turn.sources.every(
          (s) => s.paperApp === id && s.library === lib.id && s.path.startsWith('/knowledge/'),
        ),
      ).toBe(true)
      expect(turn.sources).toHaveLength(first.facts.length)
      applyAgent(m, 'a', {
        op: 'rate',
        id,
        turn: turn.id,
        positive: true,
        note: '',
        categories: [],
        revision: 0,
      })
      expect(rows()[0]).toMatchObject({
        answerId: turn.answerId,
        feedback: { positive: true },
        thread: agent.thread,
      })
      const second = await askPaper(ctx, {
        ...prompt,
        question: '只看正式版',
        previous: first.scope,
        agent: { ...agent, parent: turn.id },
      })
      expect(reviewAnswer(shelf, second).pair).toBeUndefined()
      expect(second.facts.map((f) => f.source.page)).toEqual([3, 8])
      expect(app().uses).toBe(2)
      const fault = diagnose(shelf, { question: prompt.question, answer: first }, '跨版错引')
      expect(fault.wrong).toBe(true)
      expect(rows()).toHaveLength(2)
      expect(app().turns[0].paper).toEqual(first)
      lib.state = '已归档'
      await expect(readPaperShelf(ctx, lib.id, id)).rejects.toThrow()
      expect(app().turns.every((t) => !t.paper && !t.sources.length && !t.feedback)).toBe(true)
      expect(
        rows().every((r) => !r.sources.length && !r.feedback && !r.question.includes('四药')),
      ).toBe(true)
    } finally {
      tx.mockRestore()
    }
  }, 30000)
  it('自建科研库使用发布的原件和内部引用，问答隔离于公开预置数据', async () => {
    const { lib, m, table } = await ingest(['medRxiv-21260085-v1.pdf', 'PMC8686571.pdf'])
    prepareDirectory(m)
    const ctx = {
      role: 'a' as const,
      epoch: m.epoch,
      session: m.sessions.a.revision,
      generation: m.directory?.changes.a,
    }
    const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
    try {
      const s = await readPaperShelf(ctx, lib.id)
      expect(s.editions).toHaveLength(2)
      const ask = (question: string, previous?: import('../../src/domain/paperQA').PaperContext) =>
        askPaper(ctx, { library: lib.id, question, previous, remote: false })
      const first = await ask('四药联合能显著降低28天死亡率吗？')
      expect(first.facts.length).toBeGreaterThan(1)
      expect(reviewAnswer(s, first).heading).toBe('统计口径变化')
      for (const fact of first.facts) {
        const edition = s.editions.find((e) => e.id === fact.source.item)!
        const row = evidenceRow(edition, fact, s.revision)!
        const id = [m.epoch, 'kb', lib.id, edition.id, edition.n]
        const record = (await table('versions').get(id)).paper
        expect(row).toBeDefined()
        checkRecord(edition, row, record)
        expect(() => checkRecord(edition, row, { ...record, extractionId: 'changed' })).toThrow(
          '重新解析',
        )
        await checkOriginal(await table('files').get(id), edition.fingerprint)
      }
      const next = await ask('只看正式版', first.scope)
      expect(next.facts.map((f) => f.source.page)).toEqual([3, 8])
      expect(next.facts.every((f) => f.source.path.startsWith('/knowledge/' + lib.id + '/'))).toBe(
        true,
      )
      expect((await ask('穿心莲研究的肺炎发生率是多少？')).facts).toHaveLength(0)
      const sample = { question: '四药联合能显著降低28天死亡率吗？', answer: first }
      const verdict = diagnose(s, sample, '跨版错引')
      expect(verdict.wrong).toBe(true)
      const ticket = createTicket(sample, '跨版错引', '版本绑定', '核对原件', verdict)
      const access = m.knowledge.accessRevision
      await caseRecords(ctx, s, lib.id, access, ticket)
      expect(await caseRecords(ctx, s, lib.id, access)).toHaveLength(1)
      await caseRecords(ctx, s, lib.id, access, advance(ticket, '处理', '核对锚点'))
      m.knowledge.accessRevision++
      await expect(caseRecords(ctx, s, lib.id, access)).rejects.toThrow('评测范围')
      expect(await caseRecords(ctx, s, lib.id, access + 1)).toHaveLength(0)
      m.sessions.a.active = false
      await expect(caseRecords(ctx, s, lib.id, access + 1)).rejects.toThrow()
      await expect(ask('只看正式版', first.scope)).rejects.toThrow()
    } finally {
      tx.mockRestore()
    }
  }, 30000)
  it('无关论文不能进入固定评测或随问题发送给模型', async () => {
    const { lib, m, table } = await ingest(['PMC7884931.pdf'])
    prepareDirectory(m)
    m.sessions.a.active = true
    const ctx = {
      role: 'a' as const,
      epoch: m.epoch,
      session: m.sessions.a.revision,
      generation: m.directory?.changes.a,
    }
    const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('不得联网'))
    try {
      await expect(beginBatch(ctx, lib.id, ['A01'], true)).rejects.toThrow('没有匹配')
      expect(network).not.toHaveBeenCalled()
    } finally {
      network.mockRestore()
      tx.mockRestore()
    }
  }, 30000)
  it('本地批次逐题落库、中断续跑及版本失效', async () => {
    const { lib, m, table } = await ingest(['medRxiv-21260085-v1.pdf', 'PMC8686571.pdf'])
    prepareDirectory(m)
    m.sessions.a.active = true
    const ctx = {
      role: 'a' as const,
      epoch: m.epoch,
      session: m.sessions.a.revision,
      generation: m.directory?.changes.a,
    }
    const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
    try {
      const b = await beginBatch(ctx, lib.id, ['A03', 'A04'], false)
      const step = (i: number, signal = new AbortController().signal) =>
        nextTrial(ctx, lib.id, b.id, i, signal)
      expect((await step(0)).pass).toBe(true)
      await expect(step(1, AbortSignal.abort())).rejects.toThrow()
      expect((await readBatches(ctx, lib.id))[0].rows).toHaveLength(1)
      await expect(step(0)).rejects.toThrow('进度')
      expect((await step(1)).pass).toBe(true)
      expect((await readBatches(ctx, lib.id))[0].rows).toHaveLength(2)
      const remote = await beginBatch(ctx, lib.id, ['A03'], true)
      const request = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
      try {
        const failed = await nextTrial(ctx, lib.id, remote.id, 0, new AbortController().signal)
        expect(failed).toMatchObject({ failed: true, called: true, pass: false, covered: 0 })
        expect(failed.answer).toBeUndefined()
        expect(failed.failureTrace).toMatchObject({
          state: '失败',
          origin: '评测',
          error: 'HTTP_503',
          request: { upstream: '未调用' },
        })
        expect(request).toHaveBeenCalledOnce()
      } finally {
        request.mockRestore()
      }
      await expect(readBatches({ ...ctx, session: ctx.session + 1 }, lib.id)).rejects.toThrow(
        '会话',
      )
      m.knowledge.accessRevision++
      expect(await readBatches(ctx, lib.id)).toHaveLength(0)
      await beginBatch(ctx, lib.id, ['A03'], false)
      expect(await readBatches(ctx, lib.id)).toHaveLength(1)
      lib.revision++
      expect(await readBatches(ctx, lib.id)).toHaveLength(0)
      await expect(step(2)).rejects.toThrow('进度')
    } finally {
      tx.mockRestore()
    }
  }, 30000)
  it('独立研究留出，按冻结的四个问题报告实际结果', async () => {
    const { lib, read } = await ingest(['PMC7884931.pdf'])
    const s = await read()
    expect(s.editions[0].fingerprint).toBe(holdout.sha256)
    const results = []
    for (const c of holdout.cases) {
      const q = { library: lib.id, question: c.question, remote: live, work: s.editions[0].id }
      const a = await consult(planPaper(s, lib.name, q), q, undefined, transport)
      const pass =
        c.measure === 'unavailable'
          ? a.facts.length === 0 && a.summary.includes('版本')
          : a.facts.some(
              (f) =>
                f.metric === c.measure &&
                JSON.stringify(f.value) === JSON.stringify(c.values) &&
                f.source.item === s.editions[0].id &&
                f.source.page === 7,
            )
      results.push({ ...c, pass, summary: a.summary, called: !!a.selected.length })
    }
    await record('holdout', {
      fields: s.editions[0].fields,
      outcomes: s.editions[0].results?.outcomes.length,
      results,
    })
    if (!live) expect(results.filter((r) => r.pass)).toHaveLength(4)
  }, 90000)
  it.each([
    {
      caseId: 'A01',
      category: '统计口径变化',
      pair: ['A.pre.v1', 'A.journal'],
      note: '已核对两版原件，风险差和风险比不能直接相减。',
      references: [
        ['A.journal', 'HR', 3, 0.53],
        ['A.journal', 'RD', 8, -0.08],
        ['A.pre.v1', 'aRD', 21, -0.07],
        ['A.pre.v1', 'aRR', 21, 0.62],
      ],
    },
    {
      caseId: 'B01',
      category: '显著性变化',
      pair: ['B.pre.v1', 'B.journal'],
      note: '已核对正式版与初稿的肺炎发生率，撤回初稿的结果仅供追溯。',
      references: [
        ['B.journal', 'P', 3, 0.112],
        ['B.pre.v1', 'P', 12, 0.039],
        ['B.notice.v2', '撤回', 1, undefined],
      ],
    },
  ])(
    '同库闭环 $caseId：复核$category前后，私有助手与评测中心按同一版本核验',
    async ({ caseId, category, pair, note, references }) => {
      const { m, lib, table, s, act } = await ingestPublicPapers()
      prepareDirectory(m)
      const ctx = {
        role: 'a' as const,
        epoch: m.epoch,
        session: m.sessions.a.revision,
        generation: m.directory?.changes.a,
      }
      const items = kbView(m.knowledge, ctx.role).libraries.find((l) => l.id === lib.id)!.items
      expect(s.editions).toHaveLength(6)
      expect(paperWorks(s)).toHaveLength(2)
      expect(s.history.filter((h) => h.current)).toHaveLength(3)
      for (const e of s.editions) {
        expect(editionId(e)).toBeTruthy()
        const item = items.find((i) => i.id === e.id)!
        expect(item).toMatchObject({ published: e.n, process: '处理完成' })
        const key = [m.epoch, 'kb', lib.id, e.id, e.n]
        await checkOriginal(await table('files').get(key), e.fingerprint)
        expect((await table('versions').get(key)).text.length).toBeGreaterThan(0)
        expect((await table('receipts').get(key)).count).toBeGreaterThan(0)
        expect(await table('chunks').get([...key, 1])).toBeDefined()
      }
      expect(
        s.findings
          .filter((f) => f.status === '待确认')
          .map((f) => f.category)
          .sort(),
      ).toEqual(['撤回声明', '显著性变化', '显著性变化', '证据不足', '统计口径变化'].sort())
      expect(s.findings.filter((f) => f.status === '无变化')).toHaveLength(2)
      const finding = s.findings.find(
        (f) =>
          f.category === category &&
          pair.every((key) => f.papers.some((e) => editionId(e) === key)),
      )!
      expect(finding.status).toBe('待确认')
      const id = 'private-paper-review'
      applyAgent(m, ctx.role, { op: 'paperAssistant', id, library: lib.id })
      const tx = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, table))
      const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('禁止联网'))
      try {
        const set = await publishSet(ctx, {
          name: '同库回归',
          library: lib.id,
          rows: [],
          pack: '70',
        })
        const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
        async function verify(status: '待确认' | '已确认') {
          const shelf = await readPaperShelf(ctx, lib.id, id)
          const target = (await workspace(ctx)).targets.find(
            (t) => t.app === id && t.library === lib.id,
          )!
          expect(target.revision).toBe(shelf.revision)
          const answer = await askPaper(ctx, {
            library: lib.id,
            question: set.rows.find((r) => r.id === caseId)!.question,
            remote: false,
            agent: { id, thread: status, version: target.version, channel: '站内' },
          })
          expect(answer.basis?.governanceNotice).toContain(category + ' · ' + status)
          const actual = []
          for (const fact of answer.facts) {
            const e = shelf.editions.find((e) => e.id === fact.source.item)!
            actual.push([editionId(e), fact.metric, fact.source.page, fact.value?.[0]])
            const row = evidenceRow(e, fact, shelf.revision)!
            const key = [m.epoch, 'kb', lib.id, e.id, e.n]
            checkRecord(e, row, (await table('versions').get(key)).paper)
            expect(fact.source.path).toBe(
              libraryPath(lib.id, e.id, e.n, row.page, row.start, e.extractionId),
            )
            const blob = await checkOriginal(await table('files').get(key), e.fingerprint)
            const task = getDocument({ data: await blob.arrayBuffer(), verbosity: 0 })
            try {
              const page = await (await task.promise).getPage(row.page)
              const content = await page.getTextContent()
              const { lines } = pageLines(row.page, content.items, page.getViewport({ scale: 1 }))
              expect(focusBox(row, lines)).toBeDefined()
            } finally {
              await task.destroy()
            }
          }
          expect(actual).toEqual(references)
          let run = await startTask(
            ctx,
            {
              target,
              dataset: datasetKey(set),
              rules: ['检索', '回答', '引用'],
              mode: '重新执行',
              remote: false,
            },
            'review-' + status,
          )
          for (let i = 0; i < set.rows.length; i++) run = await stepTask(ctx, run.id, run.revision)
          expect(run.state).toBe('已完成')
          expect(run.rows.filter((r) => r.status !== '通过').map((r) => r.id)).toEqual(['A01'])
          const outputs = run.rows.map((r) => latest(r)!.output!)
          expect(outputs[run.rows.findIndex((r) => r.id === caseId)].text).toBe(textOf(answer))
          expect(totals(outputs.map((o) => o.paper!))).toMatchObject({
            n: 70,
            passed: 69,
            covered: 137,
            landed: 147,
            links: 147,
            wrong: 0,
          })
          return { shelf, outputs }
        }
        const before = await verify('待确认')
        await act({
          op: 'paperReview',
          item: finding.papers[0].id,
          stamp: finding.stamp,
          action: '确认差异',
          note,
        })
        const after = await verify('已确认')
        expect(after.shelf.revision).toBeGreaterThan(before.shelf.revision)
        expect(after.shelf.findings.filter((f) => f.status === '待确认')).toHaveLength(4)
        expect(after.shelf.findings.find((f) => f.stamp === finding.stamp)?.log).toMatchObject([
          { action: '确认差异', actor: 'a', note },
        ])
        const changed = after.outputs.filter((o, i) => o.text !== before.outputs[i].text)
        expect(changed).toHaveLength(10)
        for (const [i, output] of after.outputs.entries()) {
          expect(output.text).toBe(
            before.outputs[i].text.replace(category + ' · 待确认', category + ' · 已确认'),
          )
        }
        expect(network).not.toHaveBeenCalled()
      } finally {
        network.mockRestore()
        tx.mockRestore()
      }
    },
    60000,
  )
  it('原始 PDF 发布、关联、70 题回归、证据屏蔽与落点核对', async () => {
    const { lib, start, s } = await ingestPublicPapers()
    const fixture = 'src/domain/researchPreset.json'
    const sample = JSON.parse(JSON.stringify(publicFixture(s)))
    if (process.env.AIS_EXPORT_PRESET === '1')
      await writeFile(fixture, JSON.stringify(sample, null, 2) + '\n')
    expect(sample).toEqual(JSON.parse(await readFile(fixture, 'utf8')))
    expect(s.editions.length).toBe(6)
    const pairs = { auto: linkage(start), reviewed: linkage(s), decisions: s.history.length }
    expect(pairs.reviewed).toMatchObject({ tp: 7, fp: 0, fn: 0, tn: 8 })
    await record('pairs', pairs)
    const list: ReportRow[] = []
    const details = s.editions.map((e) => ({
      version: editionId(e),
      doi: e.fields.doi,
      kind: e.fields.kind,
      rows: e.results?.outcomes.map((o) => [
        o.endpoint,
        o.estimates.map((v) => [v.metric, v.anchor.page, v.anchor.locator]),
      ]),
    }))
    for (const c of bench) {
      const { q, shelf } = trialInput(s, lib.name, lib.id, c, live)
      const plan = planPaper(shelf, lib.name, q)
      const begin = performance.now()
      try {
        const answer = await consult(plan, q, undefined, transport)
        answer.elapsed = Math.round(performance.now() - begin)
        list.push(judge(shelf, c, answer))
      } catch (e) {
        list.push(failedRow(c, (e as Error).message, true))
      }
      if (live || list.length === 70) await record('batch', { details, totals: totals(list), list })
    }
    expect(list).toHaveLength(70)
    const original = list.find((x) => x.id === 'A03')!.answer!
    if (!live)
      expect(totals(list)).toMatchObject({ covered: 137, landed: 147, links: 147, wrong: 0 })
    const cross = structuredClone(original)
    cross.facts[0].source.path = list
      .flatMap((r) => r.answer?.facts || [])
      .find((f) => f.source.item !== cross.facts[0].source.item)!.source.path
    expect(judge(s, bench[2], cross)).toMatchObject({ pass: false, wrongVersion: true })
    const bad = structuredClone(original)
    bad.facts[0].source.path += '-changed'
    expect(judge(s, bench[2], bad).issues).toContain('原文落点错误')
    const ci = structuredClone(original)
    ci.facts[0].text = ci.facts[0].text.replace('0.96', '0.86')
    expect(judge(s, bench[2], ci).pass).toBe(false)
    const altered = structuredClone(original)
    altered.facts[0].value = [99]
    expect(judge(s, bench[2], altered).pass).toBe(false)
  }, 1200000)
}

if (process.env.AIS_P6_DIR)
  it('P41 六份独立原件，反馈按观点送审，重复提交及撤权不影响原题集、流量和证据', async () => {
    const { m, table: t, lib } = await ingestPublicPapers()
    prepareDirectory(m)
    const ctx = {
      role: 'a' as const,
      epoch: m.epoch,
      session: m.sessions.a.revision,
      generation: m.directory!.changes.a,
    }
    const spy = vi.spyOn(db, 'transact').mockImplementation(async (_mode, fn) => fn(m, t))
    try {
      const { operationView } = await import('../../src/application/operations')
      const { matching, locationKey } = await import('../../src/domain/operations')
      const { submitAnswerDraft } = await import('../../src/application/answerDrafts')
      const { analysis, table } = await import('../../src/domain/analysis')
      const { assets } = await import('../../src/domain/assets')
      const id = 'p41-agent'
      applyAgent(m, 'a', { op: 'paperAssistant', id, library: lib.id })
      const agent = m.agents!.find((v) => v.id === id)!
      const before = await workspace(ctx)
      const initial = assets(m, 'a', '本地记录')
      const a = await askPaper(ctx, {
        question: '正式版说穿心莲组肺炎发生率显著更低吗？',
        library: lib.id,
        remote: false,
        agent: { id, thread: 'test41', parent: '', channel: '站内', version: 1 },
      })
      const turn = agent.turns[0]
      const rows = () => operationView(m, 'a').rows.filter((r) => r.app === id)
      expect(rows()).toHaveLength(1)
      expect(matching(rows(), 'P10', {})).toHaveLength(0)
      const cfg = { app: id, turn: turn.id, answer: turn.answerId!, execution: a.execution!.id }
      expect(rows()[0].answer).toEqual(textOf(a))
      const report = analysis(m, lib, 'a')
      const { readAnalysis } = await import('../../src/application/service')
      vi.stubGlobal('IDBKeyRange', { bound: (prefix: unknown) => prefix })
      try {
        const stats = await readAnalysis(ctx, lib.id, 'chunks', {}, '')
        expect(stats.rows).toHaveLength(3)
        expect(stats.rows.every((row) => row[4] === 'v1' && Number(row[5]) > 0)).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
      expect(table(report, 'organizations', {}).rows[0][0]).toBe('1')
      expect(table(report, 'external', {}).rows).toHaveLength(0)
      expect(assets(m, 'a', '本地记录').stock).toEqual(initial.stock)
      const cmd = {
        op: 'rate' as const,
        id,
        turn: turn.id,
        positive: false,
        categories: ['错引', '版本选择'],
        note: '只用于反馈详情的说明',
        revision: 0,
      }
      expect(() => applyAgent(m, 'a', { ...cmd, point: { claim: 'C1', evidence: 'E2' } })).toThrow(
        /观点/,
      )
      const point = { claim: 'C2', evidence: 'E2' }
      applyAgent(m, 'a', { ...cmd, point })
      applyAgent(m, 'a', { ...cmd, point })
      const row = rows()[0]
      expect(row.feedback).toMatchObject({ point, revision: 1 })
      expect(row.research?.paragraphs?.find((v) => v.id === 'C2')?.text).toContain('0.039')
      expect(row.sources.find((v) => v.claim === 'E2')?.page).toBe(12)
      expect(matching(rows(), 'P10', { app: id, reason: '错引' })).toHaveLength(1)
      expect(matching(rows(), 'P10', { reason: '依据不足' })).toHaveLength(0)
      m.paperInstall = { library: lib.id, slots: {} }
      expect(matching(rows(), 'P09', {})).toHaveLength(0)
      expect(matching(rows(), 'P10', { scope: '演示记录', reason: '错引' })).toHaveLength(1)
      expect(matching(rows(), 'P11', { locate: locationKey(row) })[0].answerId).toBe(turn.answerId)
      expect(analysis(m, lib, 'a').requests).toHaveLength(0)
      expect(assets(m, 'a', '本地记录').cited).toEqual(initial.cited)
      const x = { ...cfg, feedback: turn.feedback!.id, revision: 1, reason: '错引' }
      await expect(submitAnswerDraft(ctx, { ...x, execution: 'another' })).rejects.toThrow()
      await expect(submitAnswerDraft(ctx, { ...x, reason: '依据不足' })).rejects.toThrow()
      const draft = await submitAnswerDraft(ctx, x)
      expect(await submitAnswerDraft(ctx, x)).toMatchObject({ id: draft.id, created: false })
      const book = await workspace(ctx)
      expect(book.datasets).toEqual(before.datasets)
      expect(book.tasks).toEqual(before.tasks)
      expect(book.drafts).toHaveLength(1)
      expect(book.drafts[0]).toMatchObject({
        ...cfg,
        point,
        question: turn.question,
        reason: '错引',
      })
      expect(book.drafts[0].evidence.map((e) => e.page)).toEqual([3, 12, 1])
      expect(JSON.stringify(book.drafts)).not.toMatch(/0\.039|只用于反馈详情|expected/)
      const review = {
        app: id,
        answer: turn.answerId!,
        draftId: draft.id,
        id: 'P41-Q',
        action: '回答' as const,
        claims: ['E1'],
        expected: '',
        forbid: '',
        condition: '',
        approved: false,
      }
      await expect(
        publishSet(ctx, { name: 'P41', library: lib.id, rows: [], review }),
      ).rejects.toThrow(/审核/)
      expect((await workspace(ctx)).drafts).toHaveLength(1)
      agent.versions[0].config.rag = false
      expect((await workspace(ctx)).drafts).toHaveLength(0)
      await expect(submitAnswerDraft(ctx, x)).rejects.toThrow()
      expect(rows()).toHaveLength(0)
      expect(await readAgentTurns(ctx, id, 'copy')).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
