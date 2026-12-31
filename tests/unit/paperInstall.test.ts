import { paperTasks } from '../../src/application/workbench'
import { inScope } from '../../src/domain/workbench'
import type { Verdict } from '../../src/domain/paperConflicts'
import { applyDocument, type DocumentIntent } from '../../src/application/documents'
import { govern, paperGovernance, type Operation } from '../../src/application/governance'
import { draft } from '../../src/domain/knowledge'
import { applyKnowledge } from '../../src/domain/knowledgeCommands'
import type { Upload } from '../../src/domain/documents'
import { readFile } from 'node:fs/promises'
import { it, vi, expect } from 'vitest'
import { seed, type Role } from '../../src/domain/model'
import { prepareDirectory } from '../../src/domain/directory'
import { kbHits, kbView } from '../../src/domain/knowledge'
import type { WriteTable } from '../../src/infra/database'
import { prepare } from '../../src/features/knowledge/prepare'
import { openPdf } from '../../src/infra/pdf'
import { installation, installPaper } from '../../src/application/paperInstall'
import { processDue } from '../../src/application/documents'
import { paperShelf } from '../../src/application/paperLinks'
import { papers } from '../../src/domain/paperManifest'
import { groupStudies } from '../../src/domain/paperLinks'
import { paperPrompts, planPaper } from '../../src/domain/paperQA'
vi.mock('../../src/infra/pdf', () => ({ openPdf: vi.fn() }))
function workspace() {
  const m = seed()
  prepareDirectory(m)
  const rows = new Map<string, unknown>()
  const table = ((name: string) => {
    const get = (key: unknown) => structuredClone(rows.get(name + JSON.stringify(key)))
    const put = (value: unknown, key: unknown) =>
      rows.set(name + JSON.stringify(key), structuredClone(value))
    const getAll = (prefix: unknown[]) =>
      Array.from(rows)
        .filter(([k]) => k.startsWith(name + JSON.stringify(prefix).slice(0, -1) + ','))
        .map(([, v]) => structuredClone(v))
    return { get, put, add: put, getAll }
  }) as unknown as WriteTable
  const start = () => installPaper(m, table, 'a', { op: 'start' })
  const state = () => installation(m, 'a', kbView(m.knowledge, 'a').libraries)!
  const advance = async () => {
    for (let n = 1; n <= 6; n++) await processDue(m, table, Date.now() + n * 2000)
  }
  return { m, table, start, state, advance, rows }
}
it('P26 旧库同名、重复启动、失败与过期回调不接管旧资料或重复写入', async () => {
  const { m, start, table, state } = workspace()
  const old = m.knowledge.libraries[0]
  old.name = '公开论文示范库'
  await start()
  const count = m.knowledge.libraries.length
  const id = state().library!
  expect(id).not.toBe(old.id)
  await start()
  expect(m.knowledge.libraries).toHaveLength(count)
  expect(m.agents!.filter((a) => a.versions.at(-1)?.config.libraries.includes(id))).toHaveLength(1)
  const cmd = {
    op: 'fail' as const,
    library: id,
    id: papers[0].id,
    attempt: 0,
    config: '',
    error: '缺件',
  }
  await installPaper(m, table, 'a', cmd)
  await installPaper(m, table, 'a', { ...cmd, error: '过期结果' })
  expect(state().files[0]).toMatchObject({ error: '缺件', attempt: 1 })
  await expect(installPaper(m, table, 'b', cmd)).rejects.toThrow()
  expect(installation(m, 'b', kbView(m.knowledge, 'b').libraries)).toBeUndefined()
})
async function input(p: (typeof papers)[number], config = draft().config) {
  const file = new File(
    [new Uint8Array(await readFile(process.env.AIS_P6_DIR + '/' + p.name))],
    p.name,
    { type: 'application/pdf' },
  )
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  vi.mocked(openPdf).mockImplementationOnce((o) => getDocument({ ...o, verbosity: 0 }))
  const data = await prepare(file, config, true)
  expect(data.paper?.fingerprint).toBe(p.fingerprint)
  return { ...data, name: p.name, file, path: [], note: '', start: '', end: '' }
}
it.runIf(process.env.AIS_P6_DIR)(
  'P26 从六份原件实际入库、断点恢复、分组搜索与范围隔离',
  async () => {
    const { m, table, state, advance, start } = workspace()
    await start()
    const library = state().library!
    const lib = m.knowledge.libraries.find((l) => l.id === library)!
    const read = () => paperShelf(m, table, 'a', library, 'a')
    const config = JSON.stringify(lib.config)
    for (const [n, p] of papers.entries()) {
      const file = await input(p, lib.config)
      const options = { id: p.id, library, config, attempt: 0 }
      if (!n) {
        await installPaper(m, table, 'a', { ...options, op: 'fail', error: '缺件' })
        options.attempt++
      }
      const command = { ...options, op: 'store' as const, file }
      await installPaper(m, table, 'a', command)
      await installPaper(m, table, 'a', command)
      expect((await read()).editions).toHaveLength(n)
      await advance()
      if (n === 2) await start()
      expect(state().ready).toBe(n + 1)
    }
    const s = await read()
    const works = groupStudies(s.editions, s.history).works
    const { receiptVersions } = await import('../../src/domain/processing')
    const receipts = receiptVersions(
      kbView(m.knowledge, 'a').libraries.find((l) => l.id === library)!,
    )
    expect(receipts).toHaveLength(6)
    expect(receipts.every(({ v }) => !v.flowJob)).toBe(true)
    expect(lib.items.reduce((n, i) => n + i.versions![0].count, 0)).toBe(440)
    for (const i of lib.items) {
      const v = i.versions![0],
        key = [m.epoch, 'kb', library, i.id, 1]
      expect(await table('receipts').get(key)).toMatchObject({
        attempt: v.attempts[0].id,
        count: v.count,
      })
      expect((await table('chunks').get([...key, v.count])).text).toBeTruthy()
      expect((await table('files').get(key)).size).toBe(v.bytes)
    }
    expect(works.map((w) => w.editions.length).sort()).toEqual([2, 4])
    expect(s.history).toHaveLength(0)
    expect(paperPrompts(s)[0]).toBe('穿心莲提取物能显著降低肺炎发生率吗？')
    expect(works.every((w) => w.editions.every((e) => e.imported))).toBe(true)
    for (const [word, n] of [
      ['穿心莲', 4],
      ['四药联合', 2],
    ] as const)
      expect(
        kbHits(m.knowledge, 'a').filter((h) => h.libraryId === library && h.text.includes(word)),
      ).toHaveLength(n)
    const answer = planPaper(s, lib.name, {
      library,
      question: '穿心莲提取物能显著降低肺炎发生率吗？',
      remote: false,
    })
    expect(answer.facts.length).toBeGreaterThan(1)
    expect(answer.facts.every((f) => f.source.path.startsWith('/knowledge/' + library + '/'))).toBe(
      true,
    )
    const item = lib.items[0]
    item.state = '已删除'
    await start()
    expect(state().ready).toBe(5)
    expect(lib.items).toHaveLength(6)
    expect((await read()).editions).toHaveLength(5)
  },
  45000,
)
it.runIf(process.env.AIS_P6_DIR)(
  'P26 自建通用库启用模板，准入前隔离、单稿、补稿、拆分、校错与换版',
  async () => {
    const { m, table, advance, start, state, rows } = workspace()
    await start()
    const library = 'independent'
    const d = { ...draft(), name: '独立研究' }
    applyKnowledge(m.knowledge, 'a', { op: 'create', id: library, draft: d }, '2026-12-30')
    const l = m.knowledge.libraries.at(-1)!
    const read = () => paperShelf(m, table, 'a', library, 'a')
    const toggle = (research: boolean) =>
      applyKnowledge(
        m.knowledge,
        'a',
        {
          op: 'change',
          id: library,
          revision: l.revision,
          intent: { op: 'describe', name: d.name, category: '', intro: '', tags: [], research },
        },
        '2026-12-30',
      )
    const act = (intent: DocumentIntent) =>
      applyDocument(m, table, 'a', { library, revision: l.revision, intent })
    const upload = (file: Upload, target?: string) =>
      act({ op: 'upload', parent: '0', files: [file], target })
    const health = (intent: Operation) =>
      govern(m, 'a', { library, revision: m.governance?.[library]?.revision ?? 0, intent })
    const ask = async () =>
      planPaper(await read(), l.name, {
        library,
        question: '穿心莲提取物能显著降低肺炎发生率吗？',
        remote: false,
      })
    await expect(read()).rejects.toThrow()
    toggle(true)
    expect((await ask()).facts).toHaveLength(0)
    const first = await input(papers[0])
    const sample = state().library!
    await installPaper(m, table, 'a', {
      op: 'store',
      id: papers[0].id,
      library: sample,
      config: JSON.stringify(m.knowledge.libraries.find((lib) => lib.id === sample)?.config),
      attempt: 0,
      file: await input(papers[0], m.knowledge.libraries.find((lib) => lib.id === sample)?.config),
    })
    await advance()
    health({ op: 'policy', config: { enabled: true, policy: '标准复核', reviewers: ['a'] } })
    await upload({ ...first, fault: '解析' })
    await advance()
    const official = l.items[0],
      v = official.versions![0]
    expect(v.stage).toBe('处理失败')
    await act({ op: 'retry', item: official.id, run: v.attempts[0].id })
    await advance()
    expect(v.stage).toBe('等待准入')
    expect((await ask()).facts).toHaveLength(0)
    await start()
    expect(v.stage).toBe('等待准入')
    health({
      op: 'decide',
      entries: [{ item: official.id, n: 1, node: 0 }],
      reject: false,
      note: '已核验',
    })
    await advance()
    expect(v.review?.records.length).toBe(1)
    const single = await ask()
    expect(single.facts.length).toBeGreaterThan(0)
    expect(single.facts.every((f) => f.source.item === official.id)).toBe(true)
    await expect(upload({ ...first, name: '重命名.pdf' })).rejects.toThrow(/相同/)
    health({ op: 'policy', config: { enabled: false, policy: '', reviewers: [] } })
    const pre = await input(papers[3])
    await expect(upload(pre, official.id)).rejects.toThrow(/独立文档/)
    const sameName = new File([pre.file], first.name)
    await upload({ ...pre, file: sameName, name: '独立初稿.pdf' })
    await advance()
    const earlier = l.items[0]
    expect(earlier.versions![0].filename).toBe(v.filename)
    const pair = {
      op: 'paperLink' as const,
      basis: '已核对两稿原件与研究对象',
      item: official.id,
      other: earlier.id,
    }
    const grouped = async () => {
      const s = await read()
      return groupStudies(s.editions, s.history).works.length
    }
    expect(await grouped()).toBe(1)
    await upload(await input(papers[1]))
    await advance()
    expect(await grouped()).toBe(3)
    await act({ ...pair, decision: 'link' })
    expect(await grouped()).toBe(2)
    await act({ ...pair, decision: 'separate' })
    expect(await grouped()).toBe(3)
    await act({ ...pair, decision: 'reset' })
    expect(await grouped()).toBe(3)
    await act({ ...pair, other: l.items[0].id, decision: 'link' })
    await act({ ...pair, decision: 'link' })
    await upload(await input(papers[2]))
    await advance()
    await act({ ...pair, other: l.items[0].id, decision: 'link' })
    expect((await read()).editions).toHaveLength(4)
    expect(await grouped()).toBe(1)
    const multi = await ask()
    expect(new Set(multi.facts.map((f) => f.source.item)).size).toBeGreaterThan(1)
    expect(multi.facts.every((f) => f.source.path.startsWith('/knowledge/' + library + '/'))).toBe(
      true,
    )
    const current = async () => (await read()).editions.find((e) => e.id === official.id)!
    const e = await current()
    const row = e.results!.outcomes.find((o) => o.endpoint === 'Pneumonia')!.estimates[0].anchor
    const index = e.anchors.indexOf(row)
    const review = {
      op: 'paperRow' as const,
      item: official.id,
      n: 1,
      extraction: e.extractionId,
      index,
    }
    await expect(act({ ...review, action: 'correct', target: 9999 })).rejects.toThrow()
    await act({ ...review, action: 'exclude' })
    expect((await current()).results?.outcomes.some((o) => o.endpoint === 'Pneumonia')).toBe(false)
    await act({ ...review, action: 'restore', extraction: (await current()).extractionId })
    expect((await current()).results?.outcomes.some((o) => o.endpoint === 'Pneumonia')).toBe(true)
    const other = e.results!.outcomes.find((o) => o.endpoint.startsWith('CRP'))!.estimates[0].anchor
    const correct = {
      ...review,
      index: e.anchors.indexOf(other),
      extraction: (await current()).extractionId,
    }
    await act({ ...correct, action: 'correct', target: index })
    const corrected = await current()
    expect(corrected.results!.outcomes.some((o) => o.endpoint.startsWith('CRP'))).toBe(false)
    expect(
      corrected.results!.outcomes.find((o) => o.endpoint === 'Pneumonia')?.estimates[0].value,
    ).toBe(0.112)
    await act({ ...correct, action: 'restore', extraction: corrected.extractionId })
    const reparse = await input(papers[0])
    await act({
      op: 'paperFields',
      item: official.id,
      n: 1,
      analysis: reparse.paper,
      fields: reparse.paper!.fields,
    })
    expect((await current()).extractionId).toBe(reparse.paper!.extractionId)
    vi.stubGlobal('IDBKeyRange', { bound: (lower: unknown[]) => lower })
    try {
      await act({ op: 'reprocess', item: official.id })
    } finally {
      vi.unstubAllGlobals()
    }
    await advance()
    expect((await current()).n).toBe(2)
    const replacement = new File([first.file, '\n% platform revision\n'], first.name)
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    vi.mocked(openPdf).mockImplementationOnce((o) => getDocument({ ...o, verbosity: 0 }))
    await upload(
      { ...first, ...(await prepare(replacement, l.config, true)), file: replacement },
      official.id,
    )
    await advance()
    expect((await current()).n).toBe(3)
    expect(l.items.length).toBe(4)
    await expect(upload(first)).rejects.toThrow(/相同/)
    const key = [m.epoch, 'kb', library, official.id, 3]
    rows.delete('files' + JSON.stringify(key))
    expect((await read()).editions).toHaveLength(3)
    await act({
      op: 'restorePaper',
      item: official.id,
      n: 3,
      file: replacement,
      hash: (await table('versions').get(key)).paper.fingerprint,
    })
    expect((await read()).editions).toHaveLength(4)
    toggle(false)
    await expect(read()).rejects.toThrow()
    toggle(true)
    expect((await read()).editions).toHaveLength(4)
    expect(state().ready).toBe(1)
  },
  45000,
)

it('P26 仅含图像的真实 PDF 由 PDF.js 判定为无文字，不能形成证据', async () => {
  const draw = 'q 40 0 0 40 0 0 cm /Im Do Q'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 40 40] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + draw.length + ' >>\nstream\n' + draw + '\nendstream',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\na\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const entries = objects.map((body, i) => {
    const offset = String(pdf.length).padStart(10, '0')
    pdf += i + 1 + ' 0 obj\n' + body + '\nendobj\n'
    return offset + ' 00000 n \n'
  })
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    entries.join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    pdf.length +
    '\n%%EOF\n'
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  vi.mocked(openPdf).mockImplementationOnce((o) => getDocument({ ...o, verbosity: 0 }))
  await expect(prepare(new File([pdf], 'scan.pdf'), undefined, true)).rejects.toThrow(
    /待核验.*未提取到文字/,
  )
})

it.runIf(process.env.AIS_P6_DIR)(
  'P27 六原件同源治理、双稿权限、退回验收、撤回与旧裁定隔离',
  async () => {
    const { m, table, start, advance, state } = workspace()
    await start()
    const library = state().library!
    const l = m.knowledge.libraries.find((x) => x.id === library)!
    for (const p of papers) {
      await installPaper(m, table, 'a', {
        op: 'store',
        library,
        id: p.id,
        config: JSON.stringify(l.config),
        attempt: 0,
        file: await input(p, l.config),
      })
      await advance()
    }
    const read = (role: Role = 'a') => paperShelf(m, table, role, library)
    const list = async (role: Role = 'a') =>
      (await paperGovernance(m, table, role)).filter((x) => x.library === library)
    const todo = async (role: Role = 'a') =>
      paperTasks(m, role, await list(role)).filter((t) => inScope(t, role, 'pending'))
    const ask = async () =>
      planPaper(await read(), l.name, {
        library,
        question: '穿心莲提取物能显著降低肺炎发生率吗？',
        remote: false,
      })
    const s = await read()
    const main = s.findings.find(
      (f) => f.category === '显著性变化' && f.papers.some((e) => e.name === 'aimr-0125.pdf'),
    )!
    const { issueId, stamp } = main
    const item = main.papers[0].id,
      other = main.papers[1].id
    const view = async () => (await read()).findings.find((r) => r.issueId === issueId)!
    const cmd = (role: Role, intent: DocumentIntent, revision = l.revision) =>
      applyDocument(m, table, role, { library, revision, intent })
    const submit = (action: Verdict, role: Role = 'a', note = '核对同一表格行', assignee?: Role) =>
      cmd(role, { op: 'paperReview', item, issueId, stamp, action, assignee, note })
    const global = await list()
    expect(global).toHaveLength(7)
    expect(new Set(global.map((r) => r.issueId)).size).toBe(7)
    expect(global.filter((r) => r.pending)).toHaveLength(5)
    expect(global.filter((r) => !r.pending).map((r) => r.category)).toEqual([
      '结果一致',
      '结果一致',
    ])
    expect(await todo()).toHaveLength(5)
    expect(await todo('editor')).toHaveLength(0)
    expect(await list('b')).toEqual([])
    expect(await list('qa')).toEqual([])
    expect(JSON.stringify(global)).not.toContain('extractionId')
    expect(main).toMatchObject({ source: '导入关联', status: '待确认', log: [] })
    expect(
      [main.left, main.right].map((o) => [o!.estimates[0].value, o!.estimates[0].anchor.page]),
    ).toEqual([
      [0.039, 12],
      [0.112, 3],
    ])
    const withdrawn = s.findings.filter((f) => f.category === '撤回声明')
    expect(withdrawn).toHaveLength(1)
    expect(withdrawn[0].papers.map((e) => e.name)).toEqual([
      'medRxiv-21259912-v1.pdf',
      'medRxiv-21259912-v2.pdf',
    ])
    const crp = s.findings.filter((f) => f.category === '结果一致')
    for (const f of crp) {
      expect(f.left?.estimates[0].value).toBe(0.023)
      expect(f.right?.estimates[0].value).toBe(0.023)
      expect(f.actions).toEqual([])
      expect((await todo()).some((t) => t.id === f.issueId)).toBe(false)
    }
    const headers = s.findings.find((f) => f.endpoint === '表头与组别核验')!
    expect(headers.papers.map((e) => e.results?.population)).toEqual([undefined, undefined])
    expect(headers.tableRows?.map((rows) => rows.map((r) => r.estimates[0].value))).toEqual([
      [0.112, 0.086, 0.023],
      [0.112, 0.086, 0.023],
    ])
    expect(headers.tableRows?.map((rows) => rows[0].estimates[0].anchor.page)).toEqual([18, 3])
    expect(headers.actions).not.toContain('确认差异')
    const metric = s.findings.find((f) => f.category === '统计口径变化')!
    expect(
      [metric.left, metric.right].flatMap((o) =>
        o!.estimates.map((e) => [e.metric, e.value, e.anchor.page]),
      ),
    ).toEqual([
      ['aRD', -0.07, 21],
      ['aRR', 0.62, 21],
      ['HR', 0.53, 3],
      ['RD', -0.08, 8],
    ])
    const before = await ask()
    expect(before.basis?.governanceNotice).toContain('待确认')
    const doc = l.items.find((i) => i.id === other)!
    doc.grants.editor = 2
    await expect(submit('分派', 'a', '核对原件', 'editor')).rejects.toThrow()
    delete doc.grants.editor
    const unrelated = l.items.find(
      (i) => i.id === state().files.find((p) => p.id === 'B.pre.v3')?.item,
    )!
    const initial = l.revision
    await submit('分派', 'a', '请核对正文', 'editor')
    expect((await list()).filter((r) => r.pending)).toHaveLength(5)
    expect((await todo('editor')).map((t) => t.id)).toEqual([issueId])
    expect((await todo('editor'))[0].issuePath).toBe(
      global.find((r) => r.issueId === issueId)!.path,
    )
    expect(await todo()).toHaveLength(4)
    unrelated.grants.editor = 0
    expect((await todo('editor')).map((t) => t.id)).toEqual([issueId])
    delete unrelated.grants.editor
    await expect(
      cmd(
        'a',
        { op: 'paperReview', item, issueId, stamp, action: '确认差异', note: '过期提交' },
        initial,
      ),
    ).rejects.toThrow()
    await expect(submit('确认差异', 'editor')).rejects.toThrow()
    await expect(submit('确认差异', 'a')).rejects.toThrow()
    await expect(submit('提交复核', 'a')).rejects.toThrow()
    doc.grants.editor = 0
    await expect(submit('提交复核', 'editor')).rejects.toThrow()
    expect((await list('editor')).some((r) => r.issueId === issueId)).toBe(false)
    expect(await todo('editor')).toEqual([])
    expect((await todo()).find((t) => t.id === issueId)?.paperState).toBe('待改派')
    expect((await view()).log).toHaveLength(1)
    delete doc.grants.editor
    await submit('提交复核', 'editor', '已查两侧原件')
    expect((await todo()).find((t) => t.id === issueId)?.paperState).toBe('待验收')
    await expect(submit('退回', 'a', ' ')).rejects.toThrow()
    await submit('退回', 'a', '补充具体页码')
    expect((await todo('editor')).map((t) => t.id)).toEqual([issueId])
    await submit('提交复核', 'editor', '初稿第 12 页，正式版第 3 页')
    await submit('确认差异')
    expect((await view()).log.map((x) => x.action).reverse()).toEqual([
      '分派',
      '提交复核',
      '退回',
      '提交复核',
      '确认差异',
    ])
    expect((await list()).filter((r) => r.pending)).toHaveLength(4)
    expect(await todo()).toHaveLength(4)
    expect(await todo('editor')).toHaveLength(0)
    expect((await ask()).basis?.governanceNotice).toContain('已确认')
    expect((await ask()).facts).toEqual(
      before.facts.map((f) => ({ ...f, source: { ...f.source, paperRevision: l.revision } })),
    )
    expect((await ask()).notice.join()).toContain('撤回')
    for (const action of ['标记误报', '证据不足'] as const) {
      await submit('重新打开')
      expect(await todo()).toHaveLength(5)
      await expect(submit(action, 'a', ' ')).rejects.toThrow()
      await submit(action)
      const now = await ask()
      expect(now.basis?.governanceNotice).toBeUndefined()
      expect(now.notice.join()).toContain('撤回')
      expect(now.facts.some((f) => f.metric === '撤回')).toBe(true)
      expect(await todo()).toHaveLength(4)
    }
    await cmd('a', {
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item,
      other,
      decision: 'separate',
    })
    expect(await view()).toBeUndefined()
    expect((await read()).archive.filter((a) => a.issueId === issueId)).toHaveLength(9)
    expect((await read('b')).archive).toEqual([])
    await cmd('a', {
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item,
      other,
      decision: 'link',
    })
    expect(await view()).toMatchObject({ issueId, status: '待确认', log: [], source: '人工确认' })
    await expect(submit('重新打开')).rejects.toThrow()
    expect((await read()).archive).toHaveLength(9)
    expect(m.workspace?.tasks.some((t) => t.id === issueId)).toBeFalsy()
    await cmd('a', {
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item,
      other,
      decision: 'reset',
    })
    const fresh = await view()
    const approve: DocumentIntent = {
      op: 'paperReview',
      item,
      issueId,
      stamp: fresh.stamp,
      action: '确认差异',
      note: '重查两侧资料',
    }
    await cmd('a', approve)
    const source = await input(papers[0], l.config)
    await cmd('a', {
      op: 'paperFields',
      item: other,
      n: 1,
      analysis: source.paper,
      fields: source.paper!.fields,
    })
    // Reparse invalidates the prior link decision too. Explicitly recheck
    // the relationship before allowing another conclusion on this pair.
    expect(await view()).toBeUndefined()
    expect((await read()).history[0].current).toBe(false)
    await cmd('a', {
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item,
      other,
      decision: 'link',
    })
    expect(await view()).toMatchObject({ issueId, status: '待确认', log: [] })
    expect(
      (await read()).archive.some((e) => e.issueId === issueId && e.note === '重查两侧资料'),
    ).toBe(true)
    await expect(cmd('a', approve)).rejects.toThrow()
    expect((await todo()).filter((t) => t.id === issueId)).toHaveLength(1)
    doc.grants.editor = 2
    expect((await read('editor')).archive.some((e) => e.issueId === issueId)).toBe(false)
  },
  45000,
)

it.runIf(process.env.AIS_P6_DIR)(
  'P28 两次正式原答关联同版 B01，隔离重开后收窄结论，旧答按权限回收',
  async () => {
    const { prepareQuestion, consult, saveQuestion, linkQuestion } =
      await import('../../src/application/paperQuestions')
    const { agentView, viewTurn } = await import('../../src/application/agentAnswers')
    const { recordShelf, isB01 } = await import('../../src/domain/paperTurnRecord')
    const { auditClaim } = await import('../../src/domain/paperAudit')
    const { evidenceRow, checkRecord, checkOriginal } =
      await import('../../src/domain/paperEvidence')
    const { m, table, state, start, advance } = workspace()
    await start()
    const library = state().library!,
      l = m.knowledge.libraries.find((x) => x.id === library)!
    const app = m.agents!.find((a) => a.versions.at(-1)?.config.libraries.includes(library))!
    const shared = { library, remote: false }
    const question = '正式版说穿心莲组肺炎发生率显著更低吗？'
    const prompt = '穿心莲提取物能显著降低肺炎发生率吗？'
    const ask = async (q: string, thread = 't', store = false) => {
      const last = app.turns.findLast((t) => t.thread === thread)
      const x = {
        ...shared,
        question: q,
        previous: last?.paper?.scope,
        agent: { id: app.id, version: 1, thread, channel: '站内' as const, parent: last?.id ?? '' },
      }
      const answer = await consult(await prepareQuestion(m, table, 'a', x), x)
      if (store) {
        await linkQuestion(m, table, 'a', x, answer)
        saveQuestion(m, 'a', x, answer)
      }
      return answer
    }
    const turns = () => agentView(m, 'a').find((a) => a.id === app.id)!.turns
    expect((await ask(prompt, 'empty', true)).summary).toContain('没有已发布')
    expect(turns()[0].sources).toEqual([])
    for (const [n, p] of papers.entries()) {
      await installPaper(m, table, 'a', {
        op: 'store',
        library,
        id: p.id,
        config: JSON.stringify(l.config),
        attempt: 0,
        file: await input(p, l.config),
      })
      await advance()
      if (n === 0) {
        const single = await ask(question, 'single', true)
        expect(single.facts.map((f) => f.source.page)).toEqual([3])
        expect(single.summary).toContain('缺少')
        expect(single.record?.standard?.targets?.filter((t) => t.hit)).toHaveLength(1)
      }
    }
    expect(isB01('只看最早版本')).toBe(false)
    const { textOf } = await import('../../src/domain/paperQA')
    const a = await ask(question, 't', true)
    const original = textOf(a)
    expect(original).toMatch(/29 人中无人.*28 人中有 3 人.*0\.112/)
    expect(original).toMatch(/0\.039[\s\S]+统计分析有误[\s\S]+0\/29 对 3\/28/)
    expect(turns().find((t) => t.answerId === a.execution!.answerId)?.answer).toBe(original)
    expect(turns().find((t) => t.thread === 'empty')?.paper?.delivery?.references).toHaveLength(0)
    expect(turns().find((t) => t.thread === 'single')?.answer).not.toMatch(
      /0\.039|统计分析有误|初稿已撤回/,
    )
    expect(a.facts.map((f) => f.source.page)).toEqual([3, 12, 1])
    expect(a.summary).toContain('0.112')
    expect(a.summary).toContain('0.039')
    expect(a.record?.review.pair?.status).toBe('待确认')
    expect(a.record?.review.pair?.columns.map((c) => c.outcome.counts)).toEqual([
      ['0/29', '3/28'],
      ['0/29', '3/28'],
    ])
    expect(a.record?.standard?.targets?.map((t) => t.hit)).toEqual([true, true, true])
    const archived = JSON.stringify(a)
    const s = recordShelf(a)
    for (const f of a.facts) {
      const x = f.source,
        e = s.editions.find((e) => e.id === x.item)!
      expect(x.library).toBe(library)
      expect(auditClaim(s, a, f).error).toBe('')
      const row = evidenceRow(e, f, a.revision)!
      const k = [m.epoch, 'kb', library, e.id, e.n]
      const paper = (await table('versions').get(k)).paper
      checkRecord(e, row, paper)
      await checkOriginal(await table('files').get(k), x.fingerprint)
      expect(() => checkRecord(e, row, { ...paper, extractionId: 'changed' })).toThrow()
      for (const bad of [{ fingerprint: 'wrong' }, { anchorStart: row.start + 1 }, { v: 2 }])
        expect(evidenceRow(e, { ...f, source: { ...x, ...bad } }, a.revision)).toBeUndefined()
    }
    const why = await ask('为什么不一样？', 't', true)
    expect(why.summary).toMatch(/统计分析有误.*不足以还原/)
    expect(why.record?.standard).toBeUndefined()
    expect((await ask('只看最早版本', 't', true)).facts.map((f) => f.source.page)).toEqual([12, 1])
    const v3 = await ask('那 v3 呢？', 't', true)
    expect(v3.facts.map((f) => f.source.page)).toEqual([18])
    expect(v3.summary).toContain('v3')
    const crp = await ask('那 CRP 呢？', 't', true)
    expect(crp.summary).toContain('一致')
    expect(crp.facts.filter((f) => f.endpoint).map((f) => f.value)).toEqual([[0.023], [0.023]])
    expect(crp.record?.review.tone).toBe('same')
    const correction = await ask('0.039 是正式版的吗？')
    expect(correction.basis?.correction).toBe(true)
    expect(correction.facts.map((f) => f.source.page)).toEqual([3, 12, 1])
    expect((await ask('那正式版呢？', 'new')).summary).toContain('请明确')
    const drug = await ask('四药联合治疗能显著降低 28 天死亡率吗？', 'new')
    expect(drug.record?.review.pair?.category).toBe('统计口径变化')
    expect(drug.facts.map((f) => [f.metric, f.source.page])).toEqual(
      expect.arrayContaining([
        ['HR', 3],
        ['RD', 8],
        ['aRD', 21],
      ]),
    )
    const finding = (await paperShelf(m, table, 'a', library)).findings.find(
      (f) => f.issueId === a.decision!.issueId,
    )!
    const change = (action: Verdict, role: Role = 'a') =>
      applyDocument(m, table, role, {
        library,
        revision: l.revision,
        intent: {
          op: 'paperReview',
          item: finding.papers[0].id,
          stamp: finding.stamp,
          issueId: finding.issueId,
          action,
          assignee: action === '分派' ? 'editor' : undefined,
          note: '内部复核意见',
        },
      })
    await change('分派')
    await change('提交复核', 'editor')
    await change('退回')
    await change('提交复核', 'editor')
    await change('确认差异')
    const b = await ask(prompt, 't', true)
    expect(b.record?.standard).toEqual(a.record?.standard)
    expect(b.decision?.status).toBe('已确认')
    expect(b.execution?.id).not.toBe(a.execution?.id)
    expect(JSON.stringify(b)).not.toContain('内部复核意见')
    const read = () =>
      turns().filter((t) => t.thread === 't' && t.paper?.record?.standard?.id === 'B01')
    expect(read().map((t) => t.paper?.decision?.status)).toEqual(['待确认', '已确认'])
    await change('重新打开')
    await change('证据不足')
    const c = await ask(question, 't', true)
    expect(c.record?.review.pair).toBeUndefined()
    expect(textOf(c)).not.toMatch(/0\.039|两版报告的事件数和分母一致|已确认/)
    expect(textOf(c)).toMatch(/已撤回[\s\S]+证据不足/)
    expect(read()[0].answer).toBe(original)
    expect(c.summary).toContain('跨版证据不足')
    expect(c.summary).not.toContain('0.039')
    expect(c.facts.map((f) => f.source.page)).toEqual([3, 1])
    expect(c.notice.join()).toContain('已撤回')
    expect(read().map((t) => t.paper?.decision?.status)).toEqual(['待确认', '已确认', '证据不足'])
    expect(JSON.stringify(read()[0].paper)).toBe(archived)
    // A disabled library must never fall through to the public preset.
    l.state = '已归档'
    await expect(ask(question, 'disabled')).rejects.toThrow('科研知识库不可用')
    expect(agentView(m, 'a').find((a) => a.id === app.id)?.researchLibraries).toEqual([])
    expect(JSON.stringify(turns())).not.toContain('0.112')
    l.state = '使用中'
    expect(read()[0].answer).toBe(original)
    const previous = app.turns.at(-1)!
    const legacy = structuredClone(app.turns.find((t) => t.answerId === a.execution?.answerId)!)
    delete legacy.paper!.record
    delete legacy.paper!.delivery
    legacy.answer = textOf(legacy.paper!)
    expect(legacy.answer).not.toContain('建议引用')
    delete legacy.paper!.decision
    for (const x of legacy.sources) delete x.paperArchive
    expect(viewTurn(m, 'a', legacy, app).answer).toBe(legacy.answer)
    expect(viewTurn(m, 'a', legacy, app).paper?.record).toBeUndefined()
    // Revoke the initial draft. Even a narrowed answer relies on that
    // decision, though the only displayed citations are publication and notice.
    app.members.b = '管理者'
    const doc = l.items.find((i) => i.id === a.facts[1].source.item)!
    const visible = () => agentView(m, 'b').find((v) => v.id === app.id)!.turns
    expect(visible().some((t) => t.id === previous.id)).toBe(true)
    expect(viewTurn(m, 'b', previous, app).paper?.record?.standard).toBeUndefined()
    doc.grants.b = 0
    expect(visible().some((t) => t.id === previous.id)).toBe(false)
    expect(viewTurn(m, 'b', previous, app).paper).toBeUndefined()
    expect(viewTurn(m, 'b', legacy, app).sources).toEqual([])
    expect(visible().some((t) => t.thread === 'single')).toBe(true)
    expect(read()).toHaveLength(3)
    app.versions[0].config.libraries = []
    expect(turns()).toEqual([])
    const hidden = viewTurn(m, 'a', previous, app)
    expect(hidden.paper).toBeUndefined()
    expect(hidden.feedback).toBeUndefined()
    expect(hidden.sources).toEqual([])
    expect(hidden.question).toBe('来源版本暂不可访问')
  },
  45000,
)

it.runIf(process.env.AIS_P6_DIR)(
  'P28 独立上传只读本库，不能借用示范库题集、原文和治理记录',
  async () => {
    const { applyAgent } = await import('../../src/application/agents')
    const { prepareQuestion, consult, linkQuestion, saveQuestion } =
      await import('../../src/application/paperQuestions')
    const { agentView } = await import('../../src/application/agentAnswers')
    const { m, table, start, advance, state } = workspace()
    await start()
    const library = 'own-paper-test'
    applyKnowledge(
      m.knowledge,
      'a',
      { op: 'create', id: library, draft: { ...draft(), research: true, name: '独立论文核验' } },
      '2026-12-30',
    )
    const l = m.knowledge.libraries.find((v) => v.id === library)!
    const id = 'own-assistant'
    applyAgent(m, 'a', { id, op: 'paperAssistant', library })
    const run = async () => {
      const x = {
        library,
        question: '穿心莲提取物能显著降低肺炎发生率吗？',
        remote: false,
        agent: { id, channel: '站内' as const, version: 1, thread: crypto.randomUUID() },
      }
      const a = await consult(await prepareQuestion(m, table, 'a', x), x)
      await linkQuestion(m, table, 'a', x, a)
      saveQuestion(m, 'a', x, a)
      expect(a.record?.standard).toBeUndefined()
      expect(JSON.stringify(a)).not.toContain(state().library!)
      expect(a.facts.every((f) => f.source.path.startsWith('/knowledge/' + library + '/'))).toBe(
        true,
      )
      return a
    }
    const act = (intent: DocumentIntent) =>
      applyDocument(m, table, 'a', { library, revision: l.revision, intent })
    expect((await run()).facts).toHaveLength(0)
    for (const p of [papers[0], papers[3], papers[2]]) {
      await act({ op: 'upload', parent: '0', files: [await input(p, l.config)] })
      await advance()
      if (p === papers[0]) expect((await run()).facts.map((f) => f.source.page)).toEqual([3])
      else
        await act({
          op: 'paperLink',
          basis: '已核对两稿原件与研究对象',
          item: l.items.at(-1)!.id,
          other: l.items[0].id,
          decision: 'link',
        })
    }
    const both = await run()
    expect(both.facts.map((f) => f.source.page)).toEqual([3, 12, 1])
    expect(both.decision?.status).toBe('待确认')
    const rows = () => agentView(m, 'a').find((a) => a.id === id)!.turns
    expect(rows().map((t) => t.sources.length)).toEqual([0, 1, 3])
    const app = m.agents!.find((v) => v.id === id)!
    app.versions[0].config.libraries = [state().library!]
    await expect(run()).rejects.toThrow('应用版本、来源或渠道不可用')
    expect(rows()).toEqual([])
  },
  30000,
)

it.runIf(process.env.AIS_P6_DIR)(
  'P29 T09 自建空库、单稿、治理、送审与单题报告，撤权回收详情及导出',
  async () => {
    const db = await import('../../src/infra/database')
    const { applyAgent } = await import('../../src/application/agents')
    const ev = await import('../../src/application/evaluations')
    const { prepareQuestion, consult, linkQuestion, saveQuestion } =
      await import('../../src/application/paperQuestions')
    const { latest, datasetKey } = await import('../../src/domain/evaluations')
    const { m, table, advance } = workspace()
    const mock = vi.spyOn(db, 'transact').mockImplementation(async (_, fn) => fn(m, table))
    try {
      const ctx = {
        role: 'a' as const,
        epoch: m.epoch,
        session: m.sessions.a.revision,
        generation: m.directory!.changes.a,
      }
      const library = 't09-only',
        id = 't09-qa'
      applyKnowledge(
        m.knowledge,
        'a',
        { op: 'create', id: library, draft: { ...draft(), research: true, name: '单题验证' } },
        '2026-12-30',
      )
      const l = m.knowledge.libraries.find((x) => x.id === library)!
      applyAgent(m, 'a', { op: 'paperAssistant', id, library })
      const act = (intent: DocumentIntent) =>
        applyDocument(m, table, 'a', { library, revision: l.revision, intent })
      const d = await ev.publishSet(ctx, { name: '单题回归', library, pack: '20', rows: [] })
      const run = async (label: string, set = d) => {
        const target = (await ev.workspace(ctx)).targets.find((x) => x.app === id)!
        const task = await ev.startTask(
          ctx,
          {
            dataset: datasetKey(set),
            caseIds: [set === d ? 'B01' : set.rows[0].id],
            target,
            mode: '重新执行',
            rules: ['检索', '回答', '引用'],
            remote: false,
          },
          label,
        )
        return (await ev.stepTask(ctx, label, task.revision)).rows[0]
      }
      const empty = await run('empty')
      expect(empty.status).toBe('失败')
      expect(latest(empty)?.failure?.nodes[0].reason).toContain('科研原件')
      const { readRetrieval } = await import('../../src/application/readRetrieval')
      const interrupted = await readRetrieval(ctx, latest(empty)!.id, 1)
      if (!('detail' in interrupted)) throw Error(interrupted.state)
      expect(interrupted.detail.nodes[0].state).toBe('失败')
      expect(interrupted.detail.nodes[3].state).toBe('跳过')
      for (const p of [papers[0], papers[3], papers[2]]) {
        await act({ op: 'upload', parent: '0', files: [await input(p, l.config)] })
        await advance()
        if (p === papers[0]) {
          const one = await run('one')
          expect(latest(one)?.output?.sources.map((x) => x.page)).toEqual([3])
          expect(one.status).toBe('未通过')
        } else
          await act({
            op: 'paperLink',
            basis: '已核对两稿原件与研究对象',
            item: l.items.at(-1)!.id,
            other: l.items[0].id,
            decision: 'link',
          })
      }
      const pending = await run('pending')
      const f = (await paperShelf(m, table, 'a', library)).findings.find(
        (x) => x.issueId === latest(pending)?.output?.paper?.answer?.decision?.issueId,
      )!
      await act({
        op: 'paperReview',
        item: f.papers[0].id,
        issueId: f.issueId,
        stamp: f.stamp,
        action: '确认差异',
        note: '本库核验',
      })
      async function ask(question: string) {
        const x = {
          library,
          question,
          remote: false,
          agent: { id, channel: '站内' as const, version: 1, thread: crypto.randomUUID() },
        }
        const a = await consult(await prepareQuestion(m, table, 'a', x), x)
        await linkQuestion(m, table, 'a', x, a)
        saveQuestion(m, 'a', x, a)
        return a
      }
      const chat = await ask('穿心莲提取物能显著降低肺炎发生率吗？')
      expect(chat.decision?.status).toBe('已确认')
      expect(chat.record?.standard?.dataset).toBe(datasetKey(d))
      const row = await run('after')
      const { current, previous } = await ev.readReport(ctx, 'after', 'pending')
      expect(previous?.task.rows[0]).toEqual(pending)
      expect(latest(pending)?.output?.paper?.answer?.decision?.status).toBe('待确认')
      expect(current.task.rows[0]).toEqual(row)
      const out = latest(row)?.output
      expect(out?.paper?.answer?.decision?.status).toBe('已确认')
      expect(out?.sources.map((x) => x.page)).toEqual([3, 12, 1])
      expect(out?.paper?.targets?.map((x) => x.reference)).toEqual(out?.sources.map((x) => x.path))
      expect(
        out?.sources.every(
          (s) => s.library === library && s.path.startsWith('/knowledge/' + library + '/'),
        ),
      ).toBe(true)
      expect(out?.paper?.bindings?.map((b) => b.error)).toEqual(['', '', ''])
      expect(row.status).toBe('通过')
      const { createCitationExercise } = ev
      const { researchStock, researchActivity } =
        await import('../../src/application/researchInsights')
      const { operationView } = await import('../../src/application/operations')

      const { registerIssue, actIssue, issueBoard } = await import('../../src/application/issues')
      const app = m.agents!.find((a) => a.id === id)!
      const turn = app.turns.find((t) => t.answerId === chat.execution?.answerId)!
      const rate = {
        op: 'rate' as const,
        id,
        turn: turn.id,
        revision: 0,
        positive: false,
        note: '请核对正式版指标',
        categories: ['不准确'],
      }
      applyAgent(m, 'a', rate)
      const feedback = turn.feedback!.id
      const origin = { kind: '反馈' as const, app: id, turn: turn.id, ref: feedback }
      const ticket = await registerIssue(ctx, origin)
      applyAgent(m, 'a', { ...rate, revision: 1, note: '正式版肺炎发生率需复核' })
      expect(await registerIssue(ctx, origin)).toBe(ticket)
      const record = operationView(m, 'a').rows.find((r) => r.turn === turn.id)!
      expect(record.research?.decision?.status).toBe('已确认')
      expect(record.sources.map((x) => x.claim)).toEqual(['E1', 'E2', 'E3'])
      expect(record.feedback?.note).toBe('正式版肺炎发生率需复核')
      const { textOf } = await import('../../src/domain/paperQA')
      expect(record.answer).toBe(textOf(chat))
      expect(record.answer).toContain('0/29 对 3/28')
      expect(out?.text).toBe(record.answer)
      expect(out?.paper?.answer?.execution?.id).not.toBe(chat.execution?.id)
      expect(out?.paper?.answer?.delivery).toEqual(chat.delivery)
      await actIssue(ctx, ticket, 1, { op: '分派', responsibility: '知识治理', owner: 'a' })
      expect((await issueBoard(ctx, ticket)).detail?.issue.responsibility).toBe('知识治理')
      expect((await researchStock(m, table, 'a')).find((x) => x.id === library)).toMatchObject({
        documents: 3,
        studies: 1,
      })
      const exercise = await createCitationExercise(ctx, 'after', latest(row)!.id)
      const failed = latest(exercise.rows[0])!
      expect(failed.output?.paper?.verification?.checks.map((x) => x.actual?.page)).toEqual([
        12, 12, 1,
      ])
      expect(failed.output?.paper?.verification?.checks[0].expected?.page).toBe(3)
      const ticket2 = await registerIssue(ctx, {
        kind: '评测',
        run: exercise.id,
        row: 'B01',
        ref: failed.id,
      })
      const log = await researchActivity(m, table, ctx)
      expect(log.filter((x) => x.kind === '模拟故障')).toHaveLength(1)
      const free = await ask('只核对正式版穿心莲肺炎发生率的 P 值')
      expect(free.record?.standard).toBeUndefined()
      const review = {
        app: id,
        answer: free.execution!.answerId!,
        action: '回答' as const,
        id: 'QA-01',
        expected: '0.112',
        condition: '无正式版时拒答',
        forbid: '0.039',
        claims: free.facts.map((f) => f.id),
        approved: false,
      }
      const inputSet = { name: '审核题集', library, review, rows: [] }
      await expect(ev.publishSet(ctx, inputSet)).rejects.toThrow('审核')
      review.approved = true
      await expect(ev.publishSet(ctx, inputSet)).rejects.toThrow('审核')
      const { submitAnswerDraft } = await import('../../src/application/answerDrafts')
      const goldTurn = m
        .agents!.find((x) => x.id === id)!
        .turns.find((t) => t.answerId === review.answer)!
      const draftId = (
        await submitAnswerDraft(ctx, {
          app: id,
          turn: goldTurn.id,
          answer: review.answer,
          execution: free.execution!.id,
          reason: '原答复核',
        })
      ).id
      const editor = {
        ...ctx,
        role: 'editor' as const,
        session: m.sessions.editor.revision,
        generation: m.directory!.changes.editor,
      }
      const annotation = { ...review, endpoint: '肺炎发生率', risk: '高' as const, draftId }
      l.grants.editor = 4
      const returned = await ev.submitStandard(ctx, {
        ...inputSet,
        review: { ...annotation, expected: '错误标准' },
      })
      await ev.decideStandard(editor, returned, 1, false, '请重新核对正式版')
      await expect(ev.releaseStandard(ctx, returned, 2)).rejects.toThrow()
      const proposed = await ev.submitStandard(ctx, { ...inputSet, review: annotation })
      expect((await ev.workspace(editor)).standards.map((x) => x.id)).toEqual([proposed])
      await expect(ev.submitStandard(ctx, { ...inputSet, review: annotation })).rejects.toThrow(
        '已有',
      )
      await expect(ev.decideStandard(ctx, proposed, 1, true, '自行复核')).rejects.toThrow()
      await expect(ev.releaseStandard(ctx, proposed, 1)).rejects.toThrow()
      const pendingGold = (await ev.workspace(editor)).standards[0]
      expect(pendingGold.own).toBeUndefined()
      expect(pendingGold.endpoint).toBe('肺炎发生率')
      await expect(ev.decideStandard(editor, proposed, 1, true, '')).rejects.toThrow()
      l.grants.editor = 2
      expect((await ev.workspace(editor)).standards).toHaveLength(0)
      await expect(ev.decideStandard(editor, proposed, 1, true, '核对')).rejects.toThrow()
      l.grants.editor = 4
      await ev.decideStandard(editor, proposed, 1, true, '已核对正式版原文')
      await expect(ev.decideStandard(editor, proposed, 1, true, '重复')).rejects.toThrow()
      const approved = await ev.releaseStandard(ctx, proposed, 2)
      await expect(ev.releaseStandard(ctx, proposed, 2)).rejects.toThrow()
      expect(approved.rows[0].review?.by).toBe('editor')
      // The synthetic alternate checks matching semantics only, never the persisted standard.
      const { scoreCase } = await import('../../src/domain/evaluations')
      const probe = structuredClone(approved.rows[0])
      const alt = {
        ...probe.review!.anchors[0],
        item: 'alternate',
        page: 9,
        anchorStart: 45,
        path: '/alternate',
      }
      probe.review!.gold!.equivalents = [{ primary: 0, source: alt }]
      const output = {
        trace: free.execution!,
        text: '0.112',
        retrieved: ['alternate@' + alt.v],
        sources: [alt],
      }
      expect(scoreCase(probe, output, ['检索', '引用', '回答'])).toEqual({
        检索: true,
        引用: true,
        回答: true,
      })
      expect(
        scoreCase(probe, { ...output, sources: [{ ...alt, anchorStart: 46 }] }, ['引用']),
      ).toEqual({ 引用: false })
      expect(scoreCase(probe, { ...output, text: '0.112 与 0.039' }, ['回答'])).toEqual({
        回答: false,
      })
      expect(approved.rows[0].review!.gold!.equivalents).toEqual([])
      expect(approved.rows[0].review?.gold?.author).toBe('a')
      expect((await run('approved', approved)).status).toBe('通过')
      const updated = await ev.submitStandard(ctx, {
        ...inputSet,
        previous: datasetKey(approved),
        review: { ...annotation, expected: '错误标准' },
      })
      await expect(ev.releaseStandard(ctx, updated, 1)).rejects.toThrow()
      await ev.decideStandard(editor, updated, 1, true, '核验版本隔离')
      const revised = await ev.releaseStandard(ctx, updated, 2)
      expect(revised.version).toBe(2)
      expect((await run('revised', revised)).status).toBe('未通过')
      expect((await ev.readReport(ctx, 'approved')).current.dataset.rows[0].expected).toBe('0.112')
      // Exercise a real self-built library's separate human-reviewed feedback path.
      const ticketInfo = async () => (await issueBoard(ctx, ticket)).detail!
      const move = async (command: import('../../src/domain/issues').Command) =>
        actIssue(ctx, ticket, (await ticketInfo()).issue.revision, command)
      await move({
        op: '脱敏',
        question: '正式版穿心莲组肺炎发生率显著更低吗？',
        expected: '0.112',
        evidence: out!.sources[0].item + '@' + out!.sources[0].v,
      })
      await move({ op: '复核', baseline: 'after', note: '核对正式版出处与关键词' })
      l.revision++
      await move({ op: '变更', kind: '知识修订', note: '复核肺炎终点的版本差异' })
      await move({ op: '验证' })
      const tests = (await ticketInfo()).issue.tests!
      for (const tid of [tests.single, tests.full]) {
        let task = await ev.getTask(ctx, tid)
        task = await ev.updateTask(ctx, tid, task.revision, { op: '继续' })
        while (task.state === '运行中') task = await ev.stepTask(ctx, tid, task.revision)
        if (tid === tests.single) {
          expect(task.state).toBe('待评审')
          await expect(move({ op: '关闭', note: '尚未完成评审' })).rejects.toThrow()
          await ev.updateTask(ctx, tid, task.revision, {
            op: '评审',
            id: task.rows[0].id,
            pass: true,
            note: '依据准确',
          })
        }
      }
      const inspected = await ticketInfo()
      expect(inspected.info.failed?.governance).toBe('已确认')
      expect(inspected.comparison?.text).toContain('0.112')
      expect(inspected.comparison?.status).toBe('通过')
      expect(inspected.results?.reason).toBe('')
      await move({ op: '关闭', note: '复核本题通过及回归结果' })
      expect((await ticketInfo()).issue.outcome).toBe('知识修订已验证')
      l.items.find((i) => i.id === out!.sources[0].item)!.state = '已删除'
      await expect(ev.readReport(ctx, 'after')).rejects.toThrow()
      await expect(issueBoard(ctx, ticket)).rejects.toThrow()
      await expect(issueBoard(ctx, ticket2)).rejects.toThrow()
      const hidden = operationView(m, 'a').rows.find((r) => r.turn === turn.id)!
      expect(hidden.answer).toBe('来源版本暂不可访问')
      expect(hidden.sources).toEqual([])
      expect([hidden.feedback, hidden.execution, hidden.research]).toEqual([
        undefined,
        undefined,
        undefined,
      ])
      expect((await researchActivity(m, table, ctx)).filter((x) => x.kind === '模拟故障')).toEqual(
        [],
      )
      await expect(ev.getTask(ctx, 'approved')).rejects.toThrow()
      expect((await ev.workspace(ctx)).tasks.map((t) => t.id)).toEqual(['empty'])
      await expect(ev.readReport(ctx, 'one')).rejects.toThrow()
      expect((await ev.workspace(ctx)).datasets.some((d) => d.id === approved.id)).toBe(false)
    } finally {
      mock.mockRestore()
    }
  },
  30000,
)
it.runIf(process.env.AIS_P6_DIR)(
  'P29 六份本库 PDF 全量执行，核对逐题原文、位置与执行编号',
  async () => {
    const db = await import('../../src/infra/database')
    const ev = await import('../../src/application/evaluations')
    const { datasetKey, latest } = await import('../../src/domain/evaluations')
    const { selectReport } = await import('../../src/domain/evaluationReport')
    const { m, table, advance, state, start } = workspace()
    await start()
    const library = state().library!,
      l = m.knowledge.libraries.find((x) => x.id === library)!
    for (const p of papers) {
      await installPaper(m, table, 'a', {
        op: 'store',
        library,
        id: p.id,
        config: JSON.stringify(l.config),
        attempt: 0,
        file: await input(p, l.config),
      })
      await advance()
    }
    const mock = vi.spyOn(db, 'transact').mockImplementation(async (_, fn) => fn(m, table))
    try {
      const ctx = {
        role: 'a' as const,
        epoch: m.epoch,
        session: m.sessions.a.revision,
        generation: m.directory!.changes.a,
      }
      const { researchStock } = await import('../../src/application/researchInsights')
      const stats = await researchStock(m, table, 'a')
      expect(stats.find((x) => x.id === library)).toMatchObject({
        documents: 6,
        studies: 2,
        findings: 7,
        pending: 5,
      })
      expect(JSON.stringify(stats)).not.toContain('复核意见')
      const d = await ev.publishSet(ctx, { name: '本库七十题', library, pack: '70', rows: [] })
      const target = (await ev.workspace(ctx)).targets.find((t) => t.library === library && t.app)!
      let run = await ev.startTask(
        ctx,
        {
          dataset: datasetKey(d),
          target,
          mode: '重新执行',
          rules: ['检索', '回答', '引用'],
          remote: false,
        },
        'live-shelf',
      )
      for (let n = 0; n < 70; n++) run = await ev.stepTask(ctx, run.id, run.revision)
      const { current } = await ev.readReport(ctx, run.id)
      const rows = run.rows.map((r) => latest(r)!.output!)
      expect(
        run.rows.filter((r) => r.status !== '通过').map((r) => [r.id, r.status, latest(r)?.error]),
      ).toEqual([['A01', '未通过', undefined]])
      expect(new Set(rows.map((x) => x.trace.id)).size).toBe(70)
      expect(rows.flatMap((x) => x.sources.filter((s) => s.library !== library))).toEqual([])
      expect(rows.flatMap((x) => x.paper!.bindings!.filter((b) => b.error))).toEqual([])
      expect(
        rows.flatMap((x) =>
          x
            .paper!.targets!.filter((t) => !t.reference?.startsWith('/knowledge/' + library + '/'))
            .map((t) => t.key),
        ),
      ).toEqual([])
      const v = selectReport(current, undefined, {})
      for (const c of v.cards) {
        const drilled = selectReport(current, undefined, { metric: c.metric })
        expect(drilled.entries.length).toBe(c.total)
        expect(drilled.entries.filter((x) => x.hit)).toHaveLength(c.hits)
      }
      expect(v.cards.map((c) => c.ratio)).toEqual([
        '69/70',
        '137/137',
        '138/139',
        '147/147',
        '0/66',
        '0/20',
        '0/11',
        '0/24',
        '0/139',
        '0/139',
        '0 次',
        '0/70',
      ])
      expect(
        selectReport(current, undefined, { metric: '差异完整', part: '未命中' }).entries.map(
          (x) => x.id,
        ),
      ).toEqual(['A01'])
      const original = structuredClone(current)
      const faults: unknown[] = []
      for (const [code, reason] of [
        ['F01', '跨稿件错引'],
        ['F02', '同稿错指标'],
        ['F03', '错终点或表格行'],
        ['F04', '漏报撤回'],
        ['F05', '实际目标错'],
        ['F06', '缺引'],
      ]) {
        const v = await ev.runExperiment(ctx, run.id, code)
        expect(v.copy.errors, code).toEqual([reason])
        const { expected, declared, actual } = v.copy.check
        expect(expected?.path).toContain('/knowledge/' + library + '/')
        if (code === 'F02') expect(actual?.evidence).toContain('RD -0.08')
        if (code === 'F05') {
          expect(declared).toEqual(expected)
          expect(actual).toMatchObject({ version: 'A.pre.v1', revision: 1, page: 21, row: 294 })
          expect(actual?.path).toContain('/knowledge/' + library + '/')
          expect(expected).toMatchObject({ version: 'A.journal', revision: 1, page: 3, row: 333 })
        }
        if (code === 'F03') {
          expect(actual?.evidence).toContain('CRP P 0.023')
          expect(expected?.evidence).toContain('肺炎发生率 P 0.112')
          expect(actual?.page).toBe(expected?.page)
          expect(actual?.row).not.toBe(expected?.row)
        }
        const restored = await ev.runExperiment(ctx, run.id, code, true)
        expect(restored.copy).toEqual(v.original)
        faults.push({
          code,
          reason,
          errors: v.copy.errors,
          check: v.copy.check,
          restored: restored.copy.errors,
        })
      }
      expect((await ev.readReport(ctx, run.id)).current).toEqual(original)
      expect(rows.find((x) => x.paper?.id === 'A02')?.paper?.targets?.[0].reference).toContain(
        'anchor=294&',
      )
      expect(rows.find((x) => x.paper?.id === 'A01')?.paper?.review?.revision).toBe('P12.1')
      const { diagnosisTask } = await import('../../src/domain/diagnosisLab')
      const { diagnose } = await import('../../src/domain/diagnosis')
      const { readRetrieval: read45 } = await import('../../src/application/readRetrieval')
      const live45 = async (id: string) =>
        read45(ctx, latest(run.rows.find((x) => x.id === id)!)!.id, 1)
      expect(await live45('A01')).toMatchObject({
        assessment: { diagnosis: { findings: [{ kind: '标注争议', first: 13 }] } },
      })
      const { readGroup } = await import('../../src/application/readRetrieval')
      const { aggregate51, summarize } = await import('../../src/domain/cohort')
      const { items: reportItems } = await import('../../src/domain/evaluationReport')
      const scope51 = reportItems(original)
      const records51 = await readGroup(
        ctx,
        run.id,
        scope51.map((i) => ({
          id: i.attempt!.id,
          version: i.attempt!.output!.trace.retrievalVersion,
        })),
      )
      expect(records51.filter((r) => r.state === '完成')).toHaveLength(70)
      const aggregate = aggregate51(
        scope51.map((item, i) =>
          summarize({ item, id: item.row.id, status: item.row.status, read: records51[i] }),
        ),
      )
      const totals51 = aggregate.metrics.map(({ name, hit, total, unknown, excluded }) => ({
        name,
        hit,
        total,
        unknown,
        excluded,
      }))
      if (process.env.AIS_P51_CAPTURE === '1') console.log('P51_METRICS', JSON.stringify(totals51))
      expect(totals51[0]).toMatchObject({ hit: 39, total: 39, unknown: 14, excluded: 17 })
      expect(totals51[3]).toMatchObject({ hit: 138, total: 139 })
      expect(totals51[4]).toMatchObject({ hit: 147, total: 147 })
      expect(aggregate.groups[0].clusters.map(([k]) => k)).toEqual(['标注争议'])
      const b45 = await live45('B01')
      if (b45.state !== '完成') throw Error('B01 缺少快照')
      expect(diagnosisTask(b45.detail).map((x) => diagnose(x.snapshot).status)).toEqual([
        '需复核',
        '需复核',
        '需复核',
        '需复核',
        '记录不足',
        '需复核',
        '需复核',
        '正常',
      ])
      const { previousBad } = await import('../../src/domain/paperBench')
      const subset = run.rows.filter((r) => previousBad.includes(r.id))
      expect(subset.map((r) => r.id).sort()).toEqual([...previousBad].sort())
      expect(subset.every((r) => r.status === '通过')).toBe(true)
      const controls = d.rows.filter((r) => r.trial?.difference === 'none')
      expect(controls.length).toBeGreaterThan(0)
      if (process.env.AIS_P48_CAPTURE === '1') {
        const { mkdir, writeFile } = await import('node:fs/promises')
        const size = (x: unknown) => Buffer.byteLength(JSON.stringify(x))
        const stats = (values: number[]) => {
          const sorted = values.slice().sort((a, b) => a - b)
          const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]
          return {
            n: sorted.length,
            total: sorted.reduce((a, b) => a + b, 0),
            p50: rank(0.5),
            p95: rank(0.95),
            max: rank(1),
          }
        }
        const detail: number[] = [],
          readMs: number[] = [],
          batchMs: number[] = []
        for (const row of run.rows) {
          const start = performance.now()
          const snapshot = await live45(row.id)
          readMs.push(performance.now() - start)
          if (snapshot.state !== '完成') throw Error('缺少快照 ' + row.id)
          detail.push(size(snapshot.detail))
        }
        for (let i = 0; i < 5; i++) {
          const start = performance.now()
          const batch = await Promise.all(['B01', 'A01', 'A03', 'B04'].map(live45))
          batchMs.push(performance.now() - start)
          expect(batch.every((x) => x.state === '完成')).toBe(true)
        }
        const metrics = {
          mode: 'local-offline',
          bytes: {
            trace: stats(rows.map((o) => size(o.trace))),
            output: stats(rows.map(size)),
            row: stats(run.rows.map(size)),
            run: size(run),
            detail: stats(detail),
          },
          elapsedMs: stats(rows.map((o) => o.trace.elapsed)),
          readMs: stats(readMs),
          batch4Ms: stats(batchMs),
          attempts: run.rows.reduce((n, r) => n + r.attempts.length, 0),
          failed: run.rows.filter((r) => r.status === '失败').length,
          passed: run.rows.filter((r) => r.status === '通过').length,
          requests: rows.filter((o) => o.trace.request).length,
        }
        const reading = ['B01', 'A01', 'A03'].map((id) => {
          const o = rows[run.rows.findIndex((r) => r.id === id)]
          const body = o.paper?.answer?.delivery?.paragraphs.map(({ heading, text }) => ({
            heading,
            text,
          }))
          if (!body?.length) throw Error('缺少正文 ' + id)
          return { question: d.rows.find((r) => r.id === id)!.question, body }
        })
        await mkdir('artifacts/p48', { recursive: true })
        for (const [key, value] of Object.entries({ metrics, reading }))
          await writeFile('artifacts/p48/' + key + '.json', JSON.stringify(value, null, 2) + '\n')
      }
      if (process.env.AIS_P32_CAPTURE === '1') {
        const { mkdir, writeFile } = await import('node:fs/promises')
        const report = {
          mode: '本地核验 · 冻结回归',
          policy: run.policy,
          library,
          version: d.version,
          sources: papers.map(({ name, fingerprint }) => ({ name, fingerprint })),
          metrics: v.cards.map(({ metric, ratio }) => ({ metric, ratio })),
          previousBad,
          controls: controls.map((r) => r.id),
          faults,
          rows: run.rows.map((r, j) => {
            const o = rows[j],
              a = latest(r)!
            return {
              id: r.id,
              question: d.rows.find((x) => x.id === r.id)?.question,
              status: r.status,
              checks: a.checks,
              answer: o.text,
              trace: o.trace.id,
              steps: o.trace.nodes.map((n) => [n.name, n.state]),
              citations: o.paper?.verification?.checks,
              dispute: o.paper?.review?.revision,
            }
          }),
        }
        await mkdir('artifacts/p32', { recursive: true })
        await writeFile('artifacts/p32/regression.json', JSON.stringify(report, null, 2) + '\n')
      }
    } finally {
      mock.mockRestore()
    }
  },
  60000,
)

it.runIf(process.env.AIS_P6_DIR)(
  'P36 六份原件和全部切片逐个核对，逐稿权限与撤回范围互不扩散',
  async () => {
    const { m, table, state, advance, start } = workspace()
    await start()
    const library = state().library!,
      lib = m.knowledge.libraries.find((l) => l.id === library)!
    const { chunkTarget, resolvePosition } = await import('../../src/domain/paperPosition')
    const { published } = await import('../../src/domain/documents')
    const { readable } = await import('../../src/application/documents')
    const { citationAccess } = await import('../../src/domain/citations')
    let count = 0
    for (const p of papers) {
      const file = await input(p, lib.config)
      await installPaper(m, table, 'a', {
        op: 'store',
        id: p.id,
        library,
        config: JSON.stringify(lib.config),
        attempt: 0,
        file,
      })
      await advance()
      const item = lib.items.find((i) => i.name === p.name)!,
        v = published(item)!
      const pages = file.text.split('\n\n')
      const parts: import('../../src/domain/documents').Part[] = await table('chunks').getAll([
        m.epoch,
        'kb',
        library,
        item.id,
        1,
      ])
      expect(parts.length).toBe(v.count)
      for (const [i, part] of parts.entries()) {
        const href = chunkTarget(library, item.id, v, part, i)
        expect(href, p.name + ' #' + i).toBeTruthy()
        const query = Object.fromEntries(new URL(href!, 'http://localhost').searchParams)
        const a = resolvePosition(query, item.id, v, 1, file.paper, parts)
        expect(pages[a.page - 1].slice(a.start, a.end)).toBe(part.text)
        expect(query.fingerprint).toBe(p.fingerprint)
        expect(query.extraction).toBe(file.paper!.extractionId)
        count++
      }
    }
    expect(count).toBe(440)
    const read = (role: Role = 'a') => paperShelf(m, table, role, library)
    const s = await read()
    const answer = planPaper(s, lib.name, {
      library,
      question: '四药联合能显著降低28天死亡率吗？',
      remote: false,
    })
    const official = lib.items.find((i) => i.name === 'PMC8686571.pdf')!
    const version = published(official)!
    const record = await table('versions').get([m.epoch, 'kb', library, official.id, 1])
    const actual = answer.facts.slice(0, 2).map(({ source, id }) => {
      expect(source.item).toBe(official.id)
      const query = Object.fromEntries(new URL(source.path, 'http://localhost').searchParams)
      const hit = resolvePosition(query, official.id, version, 1, record.paper, [])
      expect(() =>
        resolvePosition(
          { ...query, anchor: String(hit.start + 1) },
          official.id,
          version,
          1,
          record.paper,
          [],
        ),
      ).toThrow(/原文行/)
      expect(() =>
        resolvePosition({ ...query, page: '0' }, official.id, version, 1, record.paper, []),
      ).toThrow(/来源页/)
      expect(() =>
        resolvePosition(
          { ...query, extraction: 'stale' },
          official.id,
          version,
          1,
          record.paper,
          [],
        ),
      ).toThrow(/批次/)
      expect(() => resolvePosition(query, official.id, version, 2, record.paper, [])).toThrow(
        /修订/,
      )
      return [id, hit.page, hit.start]
    })
    expect(actual).toEqual([
      ['E1', 3, 333],
      ['E2', 8, 974],
    ])
    const byName = (i: number) => lib.items.find((v) => v.name === papers[i].name)!
    expect(byName(3).versions![0].paperIndex!.edition).toContain('已撤回')
    expect(byName(1).versions![0].paperIndex!.edition).toBe('预印本 v3')
    expect(byName(2).versions![0].paperIndex!.edition).toContain('撤回声明')
    const cmd = (who: Role, intent: DocumentIntent) =>
      applyDocument(m, table, who, { library, revision: lib.revision, intent })
    const link = {
      op: 'paperLink' as const,
      item: official.id,
      other: byName(5).id,
      decision: 'separate' as const,
      basis: '已核对两个原件',
    }
    await expect(cmd('a', { ...link, basis: ' ' })).rejects.toThrow(/依据/)
    await cmd('a', link)
    expect((await read()).history[0].basis).toBe(link.basis)
    expect(official.versions).toHaveLength(1)
    lib.grants.editor = 4
    for (const i of lib.items) if (i !== official) i.grants.editor = 0
    const scoped = await read('editor')
    expect(scoped.editions.map((e) => e.id)).toEqual([official.id])
    expect(scoped.history).toEqual([])
    expect(scoped.findings).toEqual([])
    expect(JSON.stringify(scoped)).not.toContain(papers[5].name)
    expect(() => readable(m, 'editor', library, byName(5).id, 1, false)).toThrow()
    await expect(cmd('editor', { ...link, decision: 'link' })).rejects.toThrow(/权限/)
    const change = (op: 'delete' | 'restore') =>
      applyKnowledge(
        m.knowledge,
        'a',
        { op: 'change', id: library, revision: lib.revision, intent: { op, item: official.id } },
        '2026-12-31T12:00',
      )
    change('delete')
    expect(() => readable(m, 'a', library, official.id, 1, false)).toThrow()
    expect(citationAccess(m, 'a', answer.facts[0].source)).toBeUndefined()
    change('restore')
    expect(published(official)).toBeUndefined()
    expect((await read()).editions).toHaveLength(5)
    expect(
      citationAccess(m, 'a', { ...answer.facts[0].source, paperArchive: true }),
    ).toBeUndefined()
    vi.stubGlobal('IDBKeyRange', { bound: (lower: unknown[]) => lower })
    try {
      await cmd('a', { op: 'reprocess', item: official.id })
    } finally {
      vi.unstubAllGlobals()
    }
    expect(published(official)).toBeUndefined()
    await advance()
    expect(published(official)?.n).toBe(2)
    expect((await read()).editions).toHaveLength(6)
  },
  45000,
)

it.runIf(process.env.AIS_P6_DIR)('P38 六稿同表、三条关联、处置前后原答与历史缺失字段', async () => {
  const { m, table, start, advance, state } = workspace()
  const { issueRows, filterIssues, visibleReviewMail } =
    await import('../../src/application/issueQueue')
  const { finding } = await import('../../src/domain/governance')
  await start()
  const library = state().library!,
    lib = m.knowledge.libraries.find((l) => l.id === library)!
  for (const p of papers) {
    await installPaper(m, table, 'a', {
      op: 'store',
      library,
      id: p.id,
      config: JSON.stringify(lib.config),
      attempt: 0,
      file: await input(p, lib.config),
    })
    await advance()
  }
  const cmd = (intent: DocumentIntent, who: Role = 'a') =>
    applyDocument(m, table, who, { library, revision: lib.revision, intent })
  const key = (p: string) => state().files.find((f) => f.id === p)!.item!
  for (const [a, b] of [
    ['A.pre.v1', 'A.journal'],
    ['B.pre.v1', 'B.journal'],
    ['B.pre.v3', 'B.journal'],
  ]) {
    await cmd({
      op: 'paperLink',
      decision: 'link',
      item: key(a),
      other: key(b),
      basis: '核对原件、稿别、研究题名与来源',
    })
  }
  const read = () => paperShelf(m, table, 'a', library)
  const list = async () =>
    (await paperGovernance(m, table, 'a')).filter((p) => p.library === library)
  const s = await read()
  expect(s.history).toHaveLength(3)
  const f = s.findings.find(
    (r) => r.category === '显著性变化' && r.papers.some((e) => e.id === key('B.journal')),
  )!
  const { issueId, stamp } = f,
    item = f.papers[0].id
  const ask = async () =>
    planPaper(await read(), lib.name, {
      library,
      question: '穿心莲提取物能显著降低肺炎发生率吗？',
      remote: false,
    })
  const before = await ask(),
    frozen = JSON.stringify(before)
  const versions = JSON.stringify(lib.items.map((i) => i.versions))
  const act = (action: Verdict, role: Role = 'a', assignee?: Role) =>
    cmd(
      {
        op: 'paperReview',
        item,
        issueId,
        stamp,
        action,
        assignee,
        note: '核对第 12 页与第 3 页同一终点',
      },
      role,
    )
  const row = async () => (await list()).find((r) => r.issueId === issueId)!
  expect(await row()).toMatchObject({ workflow: '待确认', conclusion: '尚未裁定' })
  await act('确认问题')
  expect(await row()).toMatchObject({ workflow: '待分派', pending: true })
  await act('分派', 'a', 'editor')
  expect(m.personal?.editor?.mail[0].review).toEqual({ library, issueId })
  await act('提交复核', 'editor')
  expect(m.personal?.a?.mail[0].review).toEqual({ library, issueId })
  await act('退回')
  expect(await row()).toMatchObject({ workflow: '处理中', pending: true })
  await act('提交复核', 'editor')
  await act('确认差异')
  expect(await row()).toMatchObject({ workflow: '已关闭', conclusion: '已确认', pending: false })
  expect(JSON.stringify(lib.items.map((i) => i.versions))).toBe(versions)
  expect(JSON.stringify(before)).toBe(frozen)
  expect(before.basis?.governanceNotice).toContain('待确认')
  expect((await ask()).basis?.governanceNotice).toContain('已确认')
  expect((await read()).history).toHaveLength(3)
  const current = await list()
  expect(current).toHaveLength(7)
  expect(current.filter((r) => r.workflow === '待确认')).toHaveLength(4)
  expect(current.filter((r) => r.conclusion === '已确认')).toHaveLength(1)
  expect(current.filter((r) => r.conclusion === '无变化')).toHaveLength(2)
  const tasks = paperTasks(m, 'a', current)
  expect(tasks.filter((t) => inScope(t, 'a', 'pending'))).toHaveLength(4)
  expect(tasks.filter((t) => inScope(t, 'a', 'processed') && t.id === issueId)).toHaveLength(1)
  const native = finding('plain', item, '重复检测', '2026-12-31')
  const rows = issueRows([native], current, () => '原始文档')
  const all = {
    state: '',
    type: '',
    detection: '',
    term: '',
    priority: '',
    category: '',
    conclusion: '',
  }
  expect(filterIssues(rows, all).map((r) => r.id)).toContain('plain')
  expect(filterIssues(rows, all)).toHaveLength(6)
  expect(filterIssues(rows, { ...all, type: '论文复核', state: 'pending' })).toHaveLength(4)
  expect(filterIssues(rows, { ...all, conclusion: 'all' })).toHaveLength(7)
  expect(filterIssues(rows, { ...all, conclusion: '无变化' })).toHaveLength(2)
  expect(
    filterIssues(rows, { ...all, conclusion: '已确认', term: 'aimr' }).map((r) => r.id),
  ).toEqual([issueId])
  // Read an isolated legacy copy without a recorded workflow. Never backfill a closure.
  const legacy = structuredClone(m)
  delete legacy.paperReviews![0].workflow
  expect(
    (await paperGovernance(legacy, table, 'a')).find((r) => r.issueId === issueId),
  ).toMatchObject({ workflow: '未记录', conclusion: '已确认', pending: false })
  const doc = lib.items.find((i) => i.id === item)!
  const inbox = async () =>
    visibleReviewMail(m.personal!.editor!.mail, await paperGovernance(m, table, 'editor')).filter(
      (r) => r.review?.issueId === issueId,
    )
  expect(await inbox()).toHaveLength(3)
  doc.grants.editor = 0
  expect(await inbox()).toHaveLength(0)
  expect((await paperGovernance(m, table, 'editor')).some((r) => r.issueId === issueId)).toBe(false)
  delete doc.grants.editor
  expect(await inbox()).toHaveLength(3)
  expect(
    (await paperGovernance(m, table, 'editor')).filter((r) => r.issueId === issueId),
  ).toHaveLength(1)
})

it.runIf(process.env.AIS_P6_DIR)(
  'P49 自建库逐件上传六稿，未关联的第三版不应阻断明确指定正式版的评测',
  async () => {
    const { bench, trialInput } = await import('../../src/domain/paperBench')
    const { m, table, advance } = workspace()
    const library = 'p49-manual'
    applyKnowledge(
      m.knowledge,
      'a',
      { op: 'create', id: library, draft: { ...draft(), research: true, name: '独立六稿' } },
      '2026-12-31',
    )
    const lib = m.knowledge.libraries.find((x) => x.id === library)!
    const act = (intent: DocumentIntent) =>
      applyDocument(m, table, 'a', { library, revision: lib.revision, intent })
    const ids = new Map<number, string>()
    for (const i of [0, 3, 2, 1, 4, 5]) {
      await act({ op: 'upload', parent: '0', files: [await input(papers[i], lib.config)] })
      await advance()
      ids.set(i, lib.items.find((f) => f.name === papers[i].name)!.id)
    }
    for (const i of [3, 2])
      await act({
        op: 'paperLink',
        basis: '同一研究，核对稿件及撤回依据',
        item: ids.get(0)!,
        other: ids.get(i)!,
        decision: 'link',
      })
    const s = await paperShelf(m, table, 'a', library)
    const trial = bench.find((c) => c.id === 'B01')!
    const current = planPaper(s, lib.name, { library, remote: false, question: trial.question })
    expect(current.facts.map((f) => f.source.page)).toEqual([3, 12, 1])
    const { q, shelf } = trialInput(s, lib.name, library, trial, false)
    expect(q.work).toBe(current.scope?.work)
    const evaluated = planPaper(shelf, lib.name, q)
    expect(evaluated.facts.map((f) => f.source.path)).toEqual(
      current.facts.map((f) => f.source.path),
    )
    expect(evaluated.facts.some((f) => f.source.item === ids.get(1))).toBe(false)
    const ambiguous = { ...trial, question: '穿心莲不同版本报告了什么？' }
    expect(trialInput(s, lib.name, library, ambiguous, false).q.work).toBe('unresolved')
    for (const question of ['不要正式版，穿心莲的结论是什么？', '比较穿心莲初稿与正式版']) {
      expect(trialInput(s, lib.name, library, { ...trial, question }, false).q.work).toBe(
        'unresolved',
      )
    }
    const duplicate = structuredClone(s.editions.find((e) => e.id === ids.get(0))!)
    duplicate.id = 'second-journal'
    const second = { ...s, editions: [...s.editions, duplicate], history: [] }
    expect(trialInput(second, lib.name, library, trial, false).q.work).toBe('unresolved')
  },
  30000,
)
