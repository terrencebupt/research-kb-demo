import {
  prepareQuestion,
  saveQuestion,
  consult,
  type Ask,
} from '../../src/application/paperQuestions'
import { applyAgent } from '../../src/application/agents'
import { agentView } from '../../src/application/agentAnswers'
import { planPaper, paperPrompts, type PaperAnswer } from '../../src/domain/paperQA'
import { describe, it, expect, vi } from 'vitest'
import { parsePaper, pageBody, pageLines } from '../../src/domain/paperExtraction'
import { paperError, pendingFields } from '../../src/domain/paper'
import { paperShelf } from '../../src/application/paperLinks'
import {
  groupStudies,
  matchEditions,
  paperSignals,
  type Edition,
} from '../../src/domain/paperLinks'
import { seed } from '../../src/domain/model'
import {
  applyDocument,
  processDue,
  readable,
  type DocumentIntent,
} from '../../src/application/documents'
import type { WriteTable } from '../../src/infra/database'
import { prepare } from '../../src/features/knowledge/prepare'
import { openPdf } from '../../src/infra/pdf'
vi.mock('../../src/infra/pdf', () => ({ openPdf: vi.fn() }))
const view = {
  width: 500,
  height: 800,
  convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
}
const word = (str: string, x = 20, y = 700) => ({
  str,
  width: 80,
  height: 12,
  transform: [12, 0, 0, 12, x, y],
  hasEOL: true,
})
const page = (...lines: string[]) =>
  pageLines(
    1,
    lines.map((l, i) => word(l, 20, 700 - i * 25)),
    view,
  )
const record = (key = 'one') =>
  parsePaper(
    [
      page(
        'Title: Example study',
        'Authors: Jane Doe',
        'medRxiv preprint posted 2023',
        'doi: 10.1234/ABC.1',
        'Results',
        'HR 0.53',
        'Table 2',
      ),
    ],
    {},
    key,
  )
describe('论文提取与原文位置', () => {
  it('依据文件内容识别预印本，提取原行、坐标和锚点', () => {
    const p = record()
    expect(p.fields).toEqual({
      title: 'Example study',
      authors: 'Jane Doe',
      venue: 'medRxiv',
      doi: '10.1234/ABC.1',
      year: '2023',
      kind: '预印本',
    })
    expect(p.anchors[1]).toMatchObject({
      statistic: 'HR',
      section: 'Results',
      page: 1,
      box: [0.04, 213 / 800, 0.2, 225 / 800],
    })
    expect(p.anchors[2].locator).toBe('Table 2')
    p.fields.title = 'edited'
    expect(p.detected.title).toBe('Example study')
    expect(pendingFields(p.fields)).toBe('')
  })
  it('正文与参考文献、英语连词与统计量分开', () => {
    const p = parsePaper(
      [page('Results', 'coffee or tea', 'OR 0.6', '参考文献', 'doi: 10.9999/test', 'HR 0.999')],
      {},
      'x',
    )
    expect(p.anchors.map((x) => x.excerpt)).toEqual(['Results', 'OR 0.6'])
    expect(p.fields.doi).toBe('')
    expect(p.fields.kind).toBe('待核验')
    expect(pendingFields(p.fields)).toContain('DOI')
  })
  it('双栏不拼行，旋转页降级到页，字符位置可核实', () => {
    const row = { ...word('P=0.13'), hasEOL: false }
    const p = pageLines(
      12,
      [row, word('P=0.42', 300), { ...word('HR 0.3'), transform: [0, 1, 1, 0, 0, 0] }],
      view,
    )
    const r = parsePaper(
      [p, { page: 13, lines: [] }],
      { Subject: 'Journal One, 3 (2020) doi:10.1234/x' },
      'x',
    )
    expect(r.fields).toMatchObject({ year: '2020', kind: '正式版', venue: 'Journal One' })
    expect(r.emptyPages).toEqual([13])
    expect(r.anchors).toHaveLength(3)
    expect(r.anchors[2].box).toBeUndefined()
    for (const a of r.anchors) expect(pageBody(p).slice(a.start, a.end)).toBe(a.excerpt)
  })
  it('公告类型优先，校正信息校验年份与 DOI', () => {
    const p = parsePaper([page('medRxiv preprint')], { Title: '撤回声明 · 论文更正' }, 'x')
    expect(p.fields.kind).toBe('撤回声明')
    expect(paperError({ ...p.fields, year: '20xx' })).toMatch(/年份/)
    expect(paperError({ ...p.fields, doi: 'example' })).toMatch(/DOI/)
  })
  it('模拟扫描页与损坏文件均明确失败并释放加载实例', async () => {
    const destroy = vi.fn()
    const file = new File(['x'], 'scan.pdf')
    for (const broken of [false, true]) {
      const doc = {
        numPages: 1,
        getPage: async () => ({
          getTextContent: async () => ({ items: [] }),
          getViewport: () => view,
          cleanup: vi.fn(),
        }),
        getMetadata: async () => ({}),
      }
      vi.mocked(openPdf).mockImplementationOnce(
        () =>
          ({
            promise: broken ? Promise.reject(Error('broken')) : Promise.resolve(doc),
            destroy,
          }) as unknown as ReturnType<typeof openPdf>,
      )
      await expect(prepare(file, undefined, true)).rejects.toThrow(broken ? /损坏/ : /文字/)
    }
    expect(destroy).toHaveBeenCalledTimes(2)
  })
  it('同一 PDF 更名后摘要一致，普通库沿用原逻辑', async () => {
    const file = new File(['x'], 'input.pdf')
    const doc = {
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({ items: [word('HR 0.5')] }),
        getViewport: () => view,
        cleanup: vi.fn(),
      }),
      getMetadata: async () => ({ info: { Title: 'Journal test' } }),
    }
    vi.mocked(openPdf).mockReturnValue({
      promise: Promise.resolve(doc),
      destroy: vi.fn(),
    } as unknown as ReturnType<typeof openPdf>)
    const first = await prepare(file, undefined, true),
      second = await prepare(new File(['x'], 'other.pdf'), undefined, true)
    expect(first.paper?.fingerprint).toHaveLength(64)
    expect(first.paper?.fingerprint).toBe(second.paper?.fingerprint)
    vi.mocked(openPdf).mockClear()
    await expect(
      prepare(file, undefined, true, (hash) => {
        expect(hash).toBe(first.paper!.fingerprint)
        throw Error('同批论文内容重复')
      }),
    ).rejects.toThrow(/重复/)
    expect(openPdf).not.toHaveBeenCalled()
    expect(first.parts[0].page).toBe(1)
    expect((await prepare(file)).paper).toBeUndefined()
  })
})
async function liveCheck(a: PaperAnswer, question: string) {
  if (process.env.AIS_PAPER_LIVE !== '1') return
  const origin = 'http://127.0.0.1:4382'
  const result = await consult(
    a,
    { library: a.library, question, remote: true },
    undefined,
    (path, init) =>
      fetch(origin + path, { ...init, headers: { ...init?.headers, Origin: origin } }),
  )
  expect(result.tokens).toBeGreaterThan(0)
  expect(result.facts.map((f) => f.id).sort()).toEqual(a.facts.map((f) => f.id).sort())
  console.log(question, result.model, result.tokens, result.selected, result.trace.at(-1))
}
function fixture() {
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
  const act = (intent: DocumentIntent, who: 'a' | 'b' = 'a') =>
    applyDocument(m, table, who, { library: lib.id, revision: lib.revision, intent })
  const upload = async (name: string, hash: string, target?: string) => {
    const text = 'HR 0.53'
    await act({
      op: 'upload',
      parent: '0',
      target,
      files: [
        {
          file: new File([text], name),
          name,
          text,
          parts: [{ text, page: 1 }],
          path: [],
          paper: record(hash),
          start: '',
          end: '',
          note: '',
        },
      ],
    })
    const i = lib.items.find((i) => i.name === name)!
    for (let n = 1; n <= 6; n++) await processDue(m, table, Date.now() + n * 2000)
    expect(i.process).toBe('处理完成')
    return i
  }
  const get = async (id: string, n: number) =>
    (await table('versions').get([m.epoch, 'kb', lib.id, id, n])).paper
  const shelf = (who: 'a' | 'b' = 'a') => paperShelf(m, table, who, lib.id)
  return { m, lib, act, upload, get, shelf, table }
}
describe('论文入库、权限与文件修订', () => {
  it('P35 同一批次仅重试解析失败的文件，保留成功稿件、原批次和历史尝试', async () => {
    const { m, lib, act, table } = fixture()
    const files = ['one.pdf', 'two.pdf'].map((name, i) => ({
      file: new File(['paper' + i], name),
      name,
      path: [],
      note: '',
      text: 'HR 0.53',
      parts: [{ page: 1, text: 'HR 0.53' }],
      paper: record('fingerprint' + i),
      start: '',
      end: '',
      fault: i === 1 ? ('解析' as const) : undefined,
    }))
    await act({ op: 'upload', parent: '0', files })
    const settle = async () => {
      for (let n = 1; n <= 7; n++) await processDue(m, table, Date.now() + n * 2000)
    }
    await settle()
    const [one, two] = files.map((f) => lib.items.find((i) => i.name === f.name)!)
    const [ok, bad] = [one, two].map((i) => i.versions!.at(-1)!)
    expect(ok.stage).toBe('处理完成')
    expect(bad.stage).toBe('处理失败')
    expect(bad.publishedAt).toBeUndefined()
    expect(ok.batch).toBeTruthy()
    expect(bad.batch).toBe(ok.batch)
    const snapshot = structuredClone(one)
    const first = bad.attempts[0].id
    await act({ op: 'retry', item: two.id, run: first })
    await settle()
    expect(bad.stage).toBe('处理完成')
    expect(one).toEqual(snapshot)
    expect(bad.batch).toBe(ok.batch)
    expect(bad.attempts).toHaveLength(2)
    expect(bad.attempts[0].id).toBe(first)
    expect(bad.attempts[1].id).not.toBe(first)
    expect(bad.publishedAt).toBeTruthy()
    expect((await table('receipts').get([m.epoch, 'kb', lib.id, two.id, bad.n])).attempt).toBe(
      bad.attempts[1].id,
    )
  })
  it('拒绝重复内容，更新文件后不串用历史证据', async () => {
    const { upload, get, act } = fixture()
    const i = await upload('paper.pdf', 'first')
    await expect(upload('rename.pdf', 'first')).rejects.toThrow(/相同/)
    await upload('revised.pdf', 'second', i.id)
    expect((await get(i.id, 1)).fingerprint).toBe('first')
    expect((await get(i.id, 2)).fingerprint).toBe('second')
    await expect(
      act({ op: 'paperFields', n: 1, item: i.id, fields: record().fields }),
    ).rejects.toThrow(/更新/)
  })
  it('阅读者无法改写，撤权后原文及信息不再可读，关闭模板保留记录', async () => {
    const { m, lib, act, upload, get } = fixture()
    const i = await upload('paper.pdf', 'first')
    const edit = {
      op: 'paperFields' as const,
      item: i.id,
      n: 1,
      fields: { ...record().fields, authors: 'corrected' },
    }
    expect(readable(m, 'b', lib.id, i.id, 1, false)).toBeTruthy()
    await expect(act(edit, 'b')).rejects.toThrow()
    await act(edit)
    const r = await get(i.id, 1)
    expect(r.detected.authors).toBe('Jane Doe')
    expect(r.fields.authors).toBe('corrected')
    expect(r.edited).toBeTruthy()
    lib.grants.b = 0
    expect(() => readable(m, 'b', lib.id, i.id, 1, false)).toThrow()
    lib.research = false
    await expect(act(edit)).rejects.toThrow()
    expect(await get(i.id, 1)).toEqual(r)
  })
})

// Optional real-paper acceptance. The public article is not redistributed with the demo.
if (process.env.AIS_RESEARCH_PDF) {
  it('PMC8686571 真实原件通过 PDF.js 和上传解析链路，定位原始统计行', async () => {
    const { readFile } = await import('node:fs/promises')
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const input = new File(
      [new Uint8Array(await readFile(process.env.AIS_RESEARCH_PDF!))],
      'renamed.pdf',
    )
    vi.mocked(openPdf).mockImplementationOnce((options) =>
      getDocument({ ...options, verbosity: 0 }),
    )
    const { paper, parts, text } = await prepare(input, undefined, true)
    expect(paper?.fingerprint).toBe(
      'b08cbe4a18ddcaca68b4d042cc86cfdb2e3a970d7bcb1818e812824e99f62af5',
    )
    expect(paper?.pages).toBe(13)
    expect(paper?.fields).toMatchObject({
      doi: '10.1016/j.eclinm.2021.101242',
      kind: '正式版',
      venue: 'eClinicalMedicine',
    })
    expect(paper?.fields.title).toMatch(/rosuvastatin/i)
    expect(paper?.emptyPages).toEqual([])
    expect(paper?.anchors.some((a) => a.locator === 'Figure 3')).toBe(true)
    for (const page of [3, 8]) {
      const row = paper!.anchors.find(
        (a) => a.page === page && a.excerpt.includes('0.53') && a.statistic === 'HR',
      )
      expect(row?.box).toBeDefined()
      expect(parts.some((p) => p.page === page && p.text.includes('0.53'))).toBe(true)
    }
    const pages = text.split('\n\n')
    for (const a of paper!.anchors) expect(pages[a.page - 1].slice(a.start, a.end)).toBe(a.excerpt)
    expect(paper?.anchors.some((a) => a.statistic === 'or')).toBe(false)
  })
}

describe('研究、发表稿与文件修订', () => {
  const a: Edition = {
    extractionId: 'a-1',
    fields: {
      ...record().fields,
      title: 'Randomized treatment of hospitalized participants in trial one',
      authors: 'Gaitán-Duarte HG',
      doi: '10.1101/2021.07.06.21260085',
    },
    id: 'a',
    n: 1,
    date: '2021-07-10',
    anchors: [],
    name: 'a',
    editable: true,
    registration: 'NCT04359095',
    truncated: false,
  }
  const b: Edition = {
    ...a,
    id: 'b',
    date: '2021-12-20',
    fields: {
      ...a.fields,
      title: 'Randomized treatment of hospitalized participants trial one: clinical report',
      kind: '正式版',
      authors: 'H.G. Gaitan-Duarte MD MSc.',
      doi: '10.1016/J.ECLINM.2021.101242',
    },
  }
  it('跨语言标点、重音、大小写与著录次序，核验证据且不依赖文件名', () => {
    const result = matchEditions({ ...b, registration: '' }, a)
    expect(result.auto).toBe(true)
    expect(result.reasons).toContain('首位作者姓名匹配')
    expect(groupStudies([b, a], []).works[0].editions).toEqual([a, b])
    expect(groupStudies([b, a, { ...a, id: 'c' }], []).works).toHaveLength(3)
  })
  it('只有同题、同试验、同 DOI 或注册号冲突、公告和登记方向错误均不自动合并', () => {
    for (const e of [
      { ...b, fields: { ...b.fields, doi: '10.1111/unknown' } },
      { ...b, fields: { ...b.fields, title: 'Other publication' } },
      { ...b, fields: a.fields },
      { ...b, registration: 'NCT11111111' },
      { ...b, fields: { ...b.fields, kind: '撤回声明' as const } },
    ]) {
      expect(matchEditions(a, e).auto).toBe(false)
    }
    const fields = { ...a.fields, title: '干预组患者随机对照治疗效果研究', doi: '' }
    expect(
      matchEditions({ ...a, fields, registration: '' }, { ...b, fields, registration: '' })
        .candidate,
    ).toBe(true)
    expect(paperSignals('Study NCT12345678 and NCT99999999').registration).toBe('')
    expect(paperSignals('Study\nReferences\nNCT12345678').registration).toBe('')
  })
  it('不将参考文献当统计结果，允许表格附在参考文献之后', () => {
    const p = parsePaper(
      [
        page('Title: Some findings', 'References', 'HR 0.5'),
        { ...page('Table 2. Outcomes', 'Death (N=160)', 'Patients 2/160 (1.3)'), page: 2 },
      ],
      {},
      'x',
    )
    expect(p.anchors.map((r) => r.excerpt)).toEqual(['Table 2. Outcomes', 'Patients 2/160 (1.3)'])
    expect(p.anchors[1]).toMatchObject({ locator: 'Table 2', section: 'Death (N=160)', page: 2 })
  })
  it('三份稿件可关联，排除优先于传递关系，重置后重新匹配', async () => {
    const { upload, act, shelf } = fixture()
    const one = await upload('one.pdf', 'x'),
      two = await upload('two.pdf', 'y'),
      three = await upload('three.pdf', 'z')
    const op = {
      op: 'paperLink' as const,
      basis: '已核对两稿原件与研究对象',
      item: one.id,
      other: two.id,
      decision: 'link' as const,
    }
    const read = async () => {
      const x = await shelf()
      return groupStudies(x.editions, x.history)
    }
    await act(op)
    await act({ ...op, item: two.id, other: three.id })
    expect((await read()).works).toHaveLength(1)
    await act({ ...op, other: three.id, decision: 'separate' })
    const split = await read()
    expect(split.works).toHaveLength(2)
    expect(
      split.works
        .find((w) => w.editions.some((e) => e.id === one.id))!
        .editions.every((e) => e.id !== three.id),
    ).toBe(true)
    await act({ ...op, other: three.id, decision: 'reset' })
    expect((await read()).works).toHaveLength(1)
  })
  it('变更题录或替换文件需复核，文件修订不增加发表稿，共享库阻止过期操作', async () => {
    const { m, table, lib, upload, act, shelf } = fixture()
    const one = await upload('one.pdf', 'x'),
      two = await upload('two.pdf', 'y')
    const op = {
      op: 'paperLink' as const,
      basis: '已核对两稿原件与研究对象',
      item: one.id,
      other: two.id,
      decision: 'link' as const,
    }
    const rev = lib.revision
    await act(op)
    await expect(
      applyDocument(m, table, 'a', { library: lib.id, revision: rev, intent: op }),
    ).rejects.toThrow(/更新/)
    await act({
      op: 'paperFields',
      item: one.id,
      n: 1,
      fields: { ...record().fields, doi: '10.1000/other' },
    })
    expect((await shelf()).history[0].current).toBe(false)
    await act(op)
    await upload('new.pdf', 'z', one.id)
    const { editions, history } = await shelf()
    expect(editions).toHaveLength(2)
    expect(editions.find((e) => e.id === one.id)?.n).toBe(2)
    expect(groupStudies(editions, history).relation(editions[0], editions[1]).label).toBe(
      '需重新核验',
    )
  })
  it('屏蔽未发布、过期和无权稿件，以及相关审核记录，禁用模板后读写均拒绝', async () => {
    const { lib, upload, act, shelf } = fixture()
    const one = await upload('one.pdf', 'x'),
      two = await upload('two.pdf', 'y')
    const op = {
      op: 'paperLink' as const,
      basis: '已核对两稿原件与研究对象',
      item: one.id,
      other: two.id,
      decision: 'link' as const,
    }
    await expect(act({ ...op, other: one.id })).rejects.toThrow()
    await expect(act({ ...op, other: 'outside' })).rejects.toThrow()
    await act(op)
    await expect(act(op, 'b')).rejects.toThrow()
    expect((await shelf('b')).editions).toHaveLength(2)
    two.grants.b = 0
    const visible = await shelf('b')
    expect(visible.editions).toHaveLength(1)
    expect(visible.history).toEqual([])
    two.published = undefined
    expect((await shelf()).editions).toHaveLength(1)
    two.published = 1
    two.versions![0].end = '2000-01-01'
    expect((await shelf()).editions).toHaveLength(1)
    await expect(act(op)).rejects.toThrow()
    lib.research = false
    await expect(shelf()).rejects.toThrow()
    await expect(act(op)).rejects.toThrow()
  })
})
if (process.env.AIS_PREPRINT_PDF && process.env.AIS_RESEARCH_PDF) {
  it('两份真实 PDF 从上传到发布、关联、核对定位和人工纠错', async () => {
    const { readFile } = await import('node:fs/promises')
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const { act, m, table, shelf } = fixture()
    for (const [idx, path] of [
      process.env.AIS_PREPRINT_PDF!,
      process.env.AIS_RESEARCH_PDF!,
    ].entries()) {
      const file = new File([new Uint8Array(await readFile(path))], 'sample-' + idx + '.pdf')
      vi.mocked(openPdf).mockImplementationOnce((options) =>
        getDocument({ ...options, verbosity: 0 }),
      )
      const prepared = await prepare(file, undefined, true)
      const { paper, parts, text } = prepared
      if (idx === 0) {
        expect(paper?.fingerprint).toBe(
          'a6e6596c9a1cf9b97e899d005196ade4a170c9a6886e0d21f002ee9bff95d397',
        )
        expect(paper?.pages).toBe(32)
        expect(paper?.fields).toMatchObject({
          kind: '预印本',
          year: '2021',
          venue: 'medRxiv',
          doi: '10.1101/2021.07.06.21260085',
          authors: 'Gaitán-Duarte HG',
        })
        const row = paper!.anchors.find(
          (l) => l.locator === 'Table 2' && l.page === 21 && l.excerpt.includes('17/159'),
        )!
        expect(row.section).toContain('28-day mortality')
        expect(row.excerpt).toContain('0.62 (0.33 to 1.18) -0.07 (-0.17 to 0.04)')
        expect(row.box).toBeDefined()
        expect(parts.some((p) => p.page === 21 && p.text.includes('17/159'))).toBe(true)
        const pages = text.split('\n\n')
        for (const hit of paper!.anchors)
          expect(pages[hit.page - 1].slice(hit.start, hit.end)).toBe(hit.excerpt)
      }
      await act({
        op: 'upload',
        parent: '0',
        files: [{ ...prepared, file, name: file.name, start: '', end: '', note: '', path: [] }],
      })
      for (let n = 1; n <= 6; n++) await processDue(m, table, Date.now() + 2000 * n)
    }
    const read = async () => {
      const x = await shelf()
      return groupStudies(x.editions, x.history)
    }
    const first = await read()
    expect(first.works).toHaveLength(1)
    const [a, b] = first.works[0].editions
    expect(a.date).toBe('2021-07-10')
    expect(b.date).toBe('2021-12-20')
    expect([a.registration, b.registration]).toEqual(['NCT04359095', 'NCT04359095'])
    expect(first.relation(a, b).label).toBe('自动关联')
    const issues = (await shelf()).findings
    expect(issues).toHaveLength(1)
    const f = issues[0]
    expect(f.category).toBe('统计口径变化')
    expect(f.left?.counts).toEqual(['17/159', '28/161'])
    expect(f.left?.estimates[0]).toMatchObject({
      metric: 'aRD',
      value: -0.07,
      ci: [-0.17, 0.04],
      anchor: { page: 21 },
    })
    expect(f.right?.estimates.map((e) => [e.metric, e.value, e.anchor.page])).toEqual([
      ['HR', 0.53, 3],
      ['RD', -0.08, 8],
    ])
    expect(f.reason).toContain('仍包含 0')
    expect(f.right?.estimates[1].anchor.excerpt).toContain('-0.08; 95% CI')
    expect(f.papers.map((e) => e.results?.population)).toEqual(['633', '633'])
    const library = m.knowledge.libraries[0].id
    const x = await shelf()
    const ask = (question: string, previous?: PaperAnswer) =>
      planPaper(x, 'test', { library, question, remote: false, previous: previous?.scope })
    const prompts = paperPrompts(x)
    expect(prompts.length).toBeGreaterThanOrEqual(3)
    const answer = ask(prompts[0])
    expect(answer.facts.map((v) => v.metric)).toEqual(['HR', 'RD', 'aRD', 'aRR'])
    expect(answer.notice.join()).toContain('待确认')
    expect(answer.facts[0].source.path).toContain('/' + b.id + '/preview?v=1&page=3&anchor=')
    expect(answer.facts[0].source.path).toContain('extraction=' + b.extractionId)
    expect(ask(prompts[2]).summary).toContain('一致')
    const rd = ask(prompts[1])
    expect(rd.facts.map((v) => v.source.page)).toEqual([8])
    expect(ask('那预印本呢？', rd).facts.map((v) => v.source.page)).toEqual([21])
    expect(ask('0.53 是预印本的 HR 吗？').facts.map((f) => f.source.item)).toEqual([b.id])
    expect(ask('0.53 是预印本的 HR 吗？').summary).toContain('纠正')
    expect(ask('预印本 HR 是多少？').facts).toHaveLength(0)
    expect(ask('HR 是 0.999 吗？').facts).toHaveLength(0)
    expect(ask('90 天死亡率？').facts).toHaveLength(0)
    expect(ask('四药方案的副作用？').facts).toHaveLength(0)
    m.sessions.a.active = true
    applyAgent(m, 'a', { id: 'research', op: 'paperAssistant', library })
    const app = () => agentView(m, 'a').find((v) => v.id === 'research')!
    expect(app().researchLibraries).toEqual([library])
    const input: Ask = {
      library,
      question: prompts[0],
      remote: false,
      agent: { id: 'research', version: 1, channel: '站内', thread: 'demo' },
    }
    const planned = await prepareQuestion(m, table, 'a', input)
    expect(planned.facts).toHaveLength(4)
    expect((await prepareQuestion(m, table, 'a', { ...input, agent: undefined })).facts).toEqual(
      planned.facts,
    )
    saveQuestion(m, 'a', input, planned)
    expect(app().turns[0].paper?.facts).toHaveLength(4)
    expect(app().turns[0].sources).toHaveLength(4)
    const config = m.agents!.find((v) => v.id === 'research')!.versions[0].config
    config.libraries = []
    // P25 omits unbound library turns from the list. A direct lookup must still redact the payload.
    expect(app().turns).toHaveLength(0)
    const stored = m.agents!.find((v) => v.id === 'research')!
    const { viewTurn } = await import('../../src/application/agentAnswers')
    const hidden = viewTurn(m, 'a', stored.turns[0], stored)
    expect(hidden.paper).toBeUndefined()
    expect(hidden.question).toBe('来源版本暂不可访问')
    expect(hidden.sources).toEqual([])
    config.libraries = [library]
    expect(app().turns[0].paper).toBeDefined()
    await liveCheck(answer, prompts[0])
    const decision = {
      op: 'paperReview' as const,
      item: a.id,
      stamp: f.stamp,
      action: '确认差异' as const,
      note: 'HR 与绝对风险差独立核对',
    }
    await act(decision)
    expect((await shelf()).findings[0].status).toBe('已确认')
    // P28: a governance-only revision preserves the authorized original.
    expect(app().turns[0].paper?.record?.review.pair?.status).toBe('待确认')
    expect(app().turns[0].paper?.decision?.status).toBe('待确认')
    expect(app().turns[0].sources).toHaveLength(4)
    expect((await prepareQuestion(m, table, 'a', input)).notice.join()).toContain('已确认')
    const op = {
      op: 'paperLink' as const,
      basis: '已核对两稿原件与研究对象',
      item: a.id,
      other: b.id,
      decision: 'separate' as const,
    }
    await act(op)
    expect((await read()).works).toHaveLength(2)
    expect((await shelf()).findings).toEqual([])
    await expect(act(decision)).rejects.toThrow()
    await act({ ...op, decision: 'link' })
    expect((await shelf()).findings[0].status).toBe('待确认')
    await expect(act(decision)).rejects.toThrow()
    expect((await read()).relation(a, b).label).toBe('人工确认')
    await act({ ...op, decision: 'reset' })
    expect((await read()).relation(a, b).label).toBe('自动关联')
  })
}

describe('论文冲突复核事务', () => {
  it('证据不全禁止确认，校验处理人、复核状态、操作说明与读写权限', async () => {
    const { act, lib, upload, shelf } = fixture()
    const i = await upload('a.pdf', 'x'),
      j = await upload('b.pdf', 'y')
    expect((await shelf()).findings).toEqual([])
    await act({
      op: 'paperLink',
      basis: '已核对两稿原件与研究对象',
      item: i.id,
      other: j.id,
      decision: 'link',
    })
    const row = async () => (await shelf()).findings[0]
    const f = await row()
    expect(f.category).toBe('证据不足')
    const x = {
      op: 'paperReview' as const,
      item: f.papers[0].id,
      stamp: f.stamp,
      action: '分派' as const,
      note: '请核对终点与原文',
    }
    await expect(act({ ...x, action: '确认差异' })).rejects.toThrow()
    await expect(act({ ...x, assignee: 'b' })).rejects.toThrow()
    await expect(act({ ...x, note: ' ', assignee: 'a' })).rejects.toThrow()
    await expect(act({ ...x, action: '证据不足' }, 'b')).rejects.toThrow()
    await act({ ...x, assignee: 'a' })
    expect((await row()).status).toBe('处理中')
    await act({ ...x, action: '提交复核' })
    expect((await row()).status).toBe('待验收')
    await act({ ...x, action: '退回' })
    await act({ ...x, action: '提交复核' })
    await act({ ...x, action: '证据不足' })
    expect((await row()).status).toBe('证据不足')
    await act({ ...x, action: '重新打开' })
    await act({ ...x, action: '标记误报' })
    expect((await row()).log).toHaveLength(7)
    expect((await row()).status).toBe('已忽略')
    const read = (await shelf('b')).findings[0]
    expect(read.actions).toEqual([])
    expect(read.log).toEqual([])
    j.grants.b = 0
    expect((await shelf('b')).findings).toEqual([])
    await act({
      op: 'paperFields',
      item: i.id,
      n: 1,
      fields: { ...record().fields, title: '新的研究' },
    })
    expect((await shelf()).findings).toEqual([])
    lib.research = false
    await expect(act({ ...x, action: '重新打开' })).rejects.toThrow()
  })
})
if (process.env.AIS_SECONDARY_DIR) {
  it('补例三份 medRxiv 原件分离撤回声明、肺炎 P 值变化和 CRP 无变化', async () => {
    const { readFile } = await import('node:fs/promises')
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const { act, m, table, shelf } = fixture()
    const hashes = [
      '9b10e68940b982a4d17384fe8f1d612a406eff966cd70adcf0b75b2359b6bf55',
      '460a55c3bb696693626c96a779408e4d87cfca9ec6c42f4eab9a9f76411a22aa',
      '46c1cca557e7a6bd1973c6120e9aa3bdc9b66b30c808df24f4a6aca2d24b5650',
    ]
    for (const n of [1, 2, 3]) {
      const path = process.env.AIS_SECONDARY_DIR + '/medRxiv-21259912-v' + n + '.pdf'
      const file = new File([new Uint8Array(await readFile(path))], 'sample' + n + '.pdf')
      vi.mocked(openPdf).mockImplementationOnce((options) =>
        getDocument({ ...options, verbosity: 0 }),
      )
      const data = await prepare(file, undefined, true)
      expect(data.paper?.fingerprint).toBe(hashes[n - 1])
      expect(data.paper?.fields.kind).toBe(n === 2 ? '撤回声明' : '预印本')
      expect(data.paper?.fields.authors).toBe('Kulthanit Wanaratna')
      await act({
        op: 'upload',
        parent: '0',
        files: [{ ...data, file, name: file.name, start: '', end: '', note: '', path: [] }],
      })
      for (let i = 1; i <= 6; i++) await processDue(m, table, Date.now() + 2000 * i)
    }
    const first = await shelf()
    const [a, b, c] = first.editions.sort((x, y) => x.date.localeCompare(y.date))
    expect(first.findings).toHaveLength(2)
    expect(a.results?.withdrawal?.excerpt).toBe('WITHDRAWN')
    expect(b.results?.reason?.excerpt).toContain('error of statistical analysis')
    expect(c.results?.withdrawal).toBeUndefined()
    for (const peer of [b, c])
      await act({
        op: 'paperLink',
        basis: '已核对两稿原件与研究对象',
        item: a.id,
        other: peer.id,
        decision: 'link',
      })
    const issues = (await shelf()).findings
    const x = await shelf()
    const ask = (question: string) =>
      planPaper(x, 'test', { question, library: 'A', remote: false })
    const q = '肺炎发生率的 P 值有何变化？'
    const answer = ask(q)
    expect(answer.facts.map((f) => f.source.item)).toEqual([c.id, a.id, b.id])
    expect(answer.facts[0].text).toContain('0.112')
    expect(answer.facts[1].text).toContain('0.039')
    expect(answer.notice.join()).toContain('已撤回')
    expect(ask('为什么撤回预印本？').facts[0].source.item).toBe(b.id)
    expect(ask('正式版肺炎发生率的 P 值？').facts).toHaveLength(0)
    expect(ask('修订稿肺炎结果？').facts.map((f) => f.source.item)).toEqual([c.id])
    expect(ask('两版 CRP 的结果变了吗？').facts[0].text).toContain('0.023')
    await liveCheck(answer, q)
    const pneumonia = issues.find((f) => f.endpoint === 'Pneumonia')!
    expect(pneumonia.category).toBe('显著性变化')
    expect(pneumonia.left?.estimates[0]).toMatchObject({ value: 0.039, anchor: { page: 12 } })
    expect(pneumonia.right?.estimates[0]).toMatchObject({ value: 0.112, anchor: { page: 18 } })
    const crp = issues.find((f) => f.endpoint.includes('CRP'))!
    expect(crp.status).toBe('无变化')
    expect(crp.left?.estimates[0].value).toBe(0.023)
    const notices = issues.filter((f) => f.category === '撤回声明')
    expect(notices).toHaveLength(1)
    expect(notices[0].papers.map((e) => e.id)).toEqual([a.id, b.id])
    await act({
      op: 'paperReview',
      stamp: pneumonia.stamp,
      item: a.id,
      action: '确认差异',
      note: '按相同终点核验',
    })
    expect((await shelf()).findings.find((f) => f.stamp === pneumonia.stamp)?.effect).toContain(
      '仅供历史核验',
    )
  })
}
