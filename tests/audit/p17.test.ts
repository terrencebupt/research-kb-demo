// Run independently of the release tests. Observations are not product acceptance criteria.
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { evidenceRow } from '../../src/domain/paperEvidence'
import type { ReportRow } from '../../src/domain/paperBench'
import { it, expect } from 'vitest'
import { seed } from '../../src/domain/model'
import { prepareDirectory } from '../../src/domain/directory'
import { calls } from '../../src/domain/consumption'
import { applyAgent } from '../../src/application/agents'
import { agentView } from '../../src/application/agentAnswers'
import { operationView } from '../../src/application/operations'
import { askPreset, openPreset } from '../../src/application/researchPreset'
import { newThread, persistThreads, loadThreads } from '../audit/legacyThreads'
import { consult, saveQuestion, type Ask } from '../../src/application/paperQuestions'
import { publicTrial } from '../../src/application/paperTracking'
import { planPaper, textOf } from '../../src/domain/paperQA'
import { createTicket, diagnose, simulate } from '../../src/domain/paperAudit'
import { bench, totals } from '../../src/domain/paperBench'
import archived from '../../docs/research/p6-results.json'

const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const audit = (name: string, fields: Record<string, unknown>) =>
  console.info(name, JSON.stringify(fields))

it('按题号对齐两组回归题与实测归档，分别统计可用的证据和运行字段', () => {
  const byId = new Map(archived.rows.map((row) => [row.id, row]))
  const ids = bench.map((c) => c.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(byId.size).toBe(archived.rows.length)
  expect([...byId.keys()].sort()).toEqual([...ids].sort())
  audit('archive', {
    questions: ids.length,
    withPriorQuestion: bench.filter((c) => c.previous).length,
    withMaskedSources: bench.filter((c) => c.remove.length).length,
    modelCalls: archived.rows.filter((r) => r.called).length,
    nonemptyEvidence: archived.rows.filter((r) => r.evidence.length).length,
    fields: Object.keys(archived.rows[0]).sort(),
    rowsWithAnswer: archived.rows.filter((r) => Object.hasOwn(r, 'answer')).length,
    rowsWithTrace: archived.rows.filter((r) => Object.hasOwn(r, 'trace')).length,
  })
})

it('逐题运行公开评分器，区分原始观点、摘要、文字日志和评分结果', () => {
  const s = openPreset()
  const rows = bench.map((c) => publicTrial(s, c.id))
  expect(rows.map((r) => r.id)).toEqual(bench.map((c) => c.id))
  const extra = rows.filter((r) => r.answer && textOf(r.answer) !== r.answer.summary)
  const a = rows.find((r) => r.id === 'A01')!
  const d = diagnose(
    s,
    { row: a, question: bench.find((c) => c.id === a.id)!.question, answer: a.answer },
    '原始回答',
  )
  expect(d).toMatchObject({ total: 4, valid: 4, wrong: false })
  expect(a).toMatchObject({ cited: 4, correct: 3, pass: false })
  audit('publicTrial', {
    totals: totals(rows),
    questionsWithAnswer: rows.filter((r) => r.answer).length,
    withAdditionalText: extra.length,
    withFacts: rows.filter((r) => r.answer?.facts.length).length,
    withTextLog: rows.filter((r) => r.answer?.trace.some((t) => typeof t === 'string')).length,
    failed: rows.filter((r) => !r.pass).map((r) => r.id),
    a01: { sourceMatches: d.valid, acceptedByGold: a.correct, wrongVersion: d.wrong },
  })
})

it('对比同一条回答带智能体身份与未带身份的写入结果，模拟选证，不发出网络请求', async () => {
  const m = seed()
  prepareDirectory(m)
  const lib = m.knowledge.libraries[0]
  lib.research = true
  const id = 'audit-paper'
  applyAgent(m, 'a', { op: 'paperAssistant', id, library: lib.id })
  const app = agentView(m, 'a').find((a) => a.id === id)!
  expect(app.researchLibraries).toContain(lib.id)
  expect(agentView(m, 'b').find((a) => a.id === id)).toBeUndefined()
  const input: Ask = {
    library: lib.id,
    question,
    remote: true,
    agent: { id, thread: 'audit', version: app.version, channel: '站内' },
  }
  // In-memory evidence fixture for the persistence boundary only. No claim about PDF access.
  const s = { ...openPreset(), revision: lib.revision }
  const plan = planPaper(s, lib.name, input)
  expect(plan.facts.length).toBeGreaterThan(0)
  const answer = await consult(plan, input, undefined, async () =>
    Response.json({
      model: 'fixture',
      order: plan.facts.map((f) => f.id),
      focus: 'source',
      tokens: 17,
    }),
  )
  // Register the in-memory publication versions so usage checks can verify each source.
  const { seeded } = await import('../../src/domain/documents')
  const item = lib.items.find((i) => i.id === 'K1')!
  for (const e of s.editions)
    lib.items.push({ ...item, id: e.id, published: e.n, versions: [{ ...seeded(item), n: e.n }] })
  const history = () => operationView(m, 'a').rows.filter((r) => r.app === id)
  const debug = { ...input, agent: undefined }
  saveQuestion(
    m,
    'a',
    debug,
    await consult(plan, debug, undefined, async () =>
      Response.json({ model: 'fixture', order: answer.selected, tokens: 17 }),
    ),
  )
  const debugRows = history().length
  saveQuestion(m, 'a', input, structuredClone(answer))
  const rows = history()
  expect(rows).toHaveLength(1)
  expect(rows[0].answerId).toBeTruthy()
  const usage = calls(m, 'a', '本地记录').rows
  expect(usage.some((c) => c.app === id && c.message === rows[0].answerId)).toBe(true)
  audit('saveQuestion', {
    debugAgentRows: debugRows,
    agentRows: rows.length,
    unattributedCalls: usage.filter((c) => c.app === null).length,
    usageLinksToAnswer: usage.some((c) => c.message === rows[0].answerId),
    detailMessageKeyPresent: Boolean(rows[0].message),
  })
})

it('往返保存示范库会话，检测首次选证与重新加载的响应是否相同', async () => {
  const s = openPreset()
  const plan = askPreset(s, { question })
  const answer = await consult(
    plan,
    { library: plan.library, question, remote: true },
    undefined,
    async () =>
      Response.json({
        model: 'fixture',
        order: [plan.facts[0].id],
        tokens: 17,
        focus: 'source',
      }),
  )
  const thread = newThread()
  thread.turns.push({ q: question, a: answer })
  const data = new Map<string, string>()
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v)
    },
  }
  persistThreads(store, 'audit', [thread], thread.id)
  const saved = loadThreads(store, 'audit', s).active.turns[0]
  expect(saved.q).toBe(question)
  expect(saved.a.facts.map((f) => f.id)).toEqual(answer.facts.map((f) => f.id))
  audit('history', {
    sameModel: answer.model === saved.a.model,
    sameSelection: JSON.stringify(answer.selected) === JSON.stringify(saved.a.selected),
    before: answer.selected.length,
    after: saved.a.selected.length,
  })
})

it('验证注入只改样本副本，列出工单能追溯的字段', () => {
  const s = openPreset()
  const answer = askPreset(s, { question })
  const sample = { question, answer }
  const original = structuredClone(answer)
  const before = diagnose(s, sample, '跨版错引')
  const ticket = createTicket(sample, '跨版错引', '版本绑定', '核对出处', before)
  const after = diagnose(s, sample, '原始回答')
  expect(simulate(s, answer, '跨版错引').facts).not.toEqual(original.facts)
  expect(answer).toEqual(original)
  expect(before.wrong).toBe(true)
  expect(after.wrong).toBe(false)
  audit('injection', {
    injected: before.valid,
    clean: after.valid,
    total: after.total,
    storedFields: Object.keys(JSON.parse(JSON.stringify(ticket))).sort(),
  })
})

// Optional read-only reconciliation. Never print local paths, prompts, documents or raw responses.
const file = process.env.P17_LIVE_BATCH
if (file)
  it('只读核对历史批次与公开报告，并测试能否唯一定位公开证据', async () => {
    const raw: { list: ReportRow[]; totals: unknown } = JSON.parse(await readFile(file, 'utf8'))
    const rows = new Map(raw.list.map((r) => [r.id, r]))
    expect(rows.size === raw.list.length && rows.size === archived.rows.length).toBe(true)
    expect(raw.totals).toEqual(archived.fusion)
    const shelf = openPreset()
    let unique = 0,
      ambiguous = 0,
      absent = 0,
      withLog = 0,
      sameIndex = 0
    const differentAnswers: string[] = []
    const summaries: string[] = [],
      notices: string[] = [],
      claims: string[] = [],
      order: string[] = []
    const signature = (answer: NonNullable<ReportRow['answer']>) =>
      answer.facts.map((f) =>
        JSON.stringify([
          f.id,
          f.label,
          f.text,
          f.metric,
          f.value,
          f.source.title,
          f.source.page,
          f.source.quote,
        ]),
      )
    const same = (l: unknown, r: unknown) => JSON.stringify(l) === JSON.stringify(r)
    for (const record of archived.rows) {
      const r = rows.get(record.id)!
      expect(Boolean(r?.answer), record.id).toBe(true)
      const a = r.answer!
      const { fixed, ...published } = record
      void fixed // The independent fixed-evidence run is a different source.
      const projected = {
        id: r.id,
        pass: r.pass,
        issues: r.issues,
        missing: r.missing,
        expected: r.required,
        correct: r.correct,
        cited: r.cited,
        links: r.links,
        landed: r.landed,
        called: r.called,
        failed: r.failed,
        difference: r.difference,
        wrongVersion: r.wrongVersion,
        ms: a.elapsed,
        tokens: a.tokens,
        order: a.selected,
        restored: r.rawMissing,
        evidence: a.facts.map((f) => f.id + ' ' + f.label + ' ' + f.metric + ' p.' + f.source.page),
      }
      expect(isDeepStrictEqual(projected, published), record.id).toBe(true)
      if (a.trace?.length && a.trace.every((t) => typeof t === 'string')) withLog++
      const now = publicTrial(shelf, r.id).answer!
      if (textOf(now) !== textOf(a)) differentAnswers.push(r.id)
      if (now.summary !== a.summary) summaries.push(r.id)
      if (!same(a.notice, now.notice)) notices.push(r.id)
      if (!same(signature(a).sort(), signature(now).sort())) claims.push(r.id)
      else if (!same(signature(a), signature(now))) order.push(r.id)
      for (const f of a.facts) {
        // The preset filtered unused anchors and renamed internal IDs. Test each candidate on
        // a copy using the actual metric-aware validator. Never change a historical reference.
        const candidates = shelf.editions
          .filter((e) => e.name === f.source.title && e.n === f.source.v)
          .flatMap((e) =>
            e.anchors.flatMap((_, index) => {
              const source = { ...f.source, item: e.id, index, paperRevision: shelf.revision }
              return evidenceRow(e, { ...f, source }, shelf.revision) ? [index] : []
            }),
          )
        if (!candidates.length) absent++
        else if (candidates.length > 1) ambiguous++
        else {
          unique++
          if (candidates[0] === f.source.index) sameIndex++
        }
      }
    }
    audit('reconcile', {
      aligned: rows.size,
      withLog,
      unique,
      ambiguous,
      absent,
      sameIndex,
      differentAnswers,
      summaries,
      notices,
      claims,
      order,
    })
    expect({ unique, ambiguous, absent }).toEqual({
      unique: archived.fusion.links,
      ambiguous: 0,
      absent: 0,
    })
    expect(withLog).toBe(archived.rows.length)
  })
