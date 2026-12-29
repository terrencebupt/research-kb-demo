import { caseRecords } from '../../src/application/paperTracking'
import { diagnose, createTicket, advance } from '../../src/domain/paperAudit'
import { evidenceRow, checkRecord, checkOriginal } from '../../src/domain/paperEvidence'
import { reviewAnswer } from '../../src/domain/paperReview'
import { askPaper, readPaperShelf } from '../../src/application/service'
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
import { planPaper, paperWorks, type Shelf } from '../../src/domain/paperQA'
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
async function ingest(names: string[]) {
  const m = seed(),
    lib = m.knowledge.libraries[0]
  lib.research = true
  const values = new Map<string, unknown>()
  const table = ((name: string) => {
    const get = (key: unknown) => structuredClone(values.get(name + JSON.stringify(key)))
    const put = (value: unknown, key: unknown) =>
      values.set(name + JSON.stringify(key), structuredClone(value))
    return { get, put, add: put }
  }) as unknown as WriteTable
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
  it('P18 两份真实 PDF 入库，调试、正式问答、评价及撤权后的历史隔离', async () => {
    const { lib, m, table } = await ingest(['medRxiv-21260085-v1.pdf', 'PMC8686571.pdf'])
    prepareDirectory(m)
    const { applyAgent } = await import('../../src/application/agents')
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
  it('原始 PDF 发布、关联、70 题回归、证据屏蔽与落点核对', async () => {
    const { act, lib, read } = await ingest([
      'medRxiv-21260085-v1.pdf',
      'PMC8686571.pdf',
      'aimr-0125.pdf',
      ...[1, 2, 3].map((n) => 'medRxiv-21259912-v' + n + '.pdf'),
    ])
    const start = await read()
    const id = (key: string) => start.editions.find((e) => editionId(e) === key)!.id
    for (const peer of ['B.notice.v2', 'B.pre.v3', 'B.journal'])
      await act({ op: 'paperLink', item: id('B.pre.v1'), other: id(peer), decision: 'link' })
    const s = await read()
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
