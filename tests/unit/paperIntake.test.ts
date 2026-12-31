import { it, expect } from 'vitest'
import { seed } from '../../src/domain/model'
import {
  draft,
  initialConfig,
  validateDraft,
  withoutPaperOptions,
  kbView,
} from '../../src/domain/knowledge'
import { parsePaper } from '../../src/domain/paperExtraction'
import { papers, indexPaper } from '../../src/domain/paperManifest'
import {
  applyPaperOptions,
  checkFingerprint,
  matchesPaper,
  publicChecklist,
  paperState,
} from '../../src/domain/paperIntake'
import { type Version } from '../../src/domain/documents'

function source(hash: string) {
  const paper = parsePaper(
    [
      {
        page: 1,
        lines: [
          { text: 'Table 1', start: 0 },
          { text: 'HR 0.6', start: 9 },
        ],
      },
    ],
    {},
    hash,
  )
  paper.fields = {
    ...paper.fields,
    title: 'Clinical study',
    authors: 'Lee, Zhang',
    doi: '10.5555/Paper',
    kind: '正式版',
  }
  return paper
}
function demo() {
  const lib = kbView(seed().knowledge, 'a').libraries.find((l) => l.id === 'A')!
  lib.research = true
  const old = lib.items.find((i) => i.kind === 'file')!
  lib.items = papers.map((p) => ({
    ...old,
    id: p.id,
    parent: '0',
    name: p.name,
    versions: [
      {
        format: 'pdf',
        n: 1,
        stage: '处理完成',
        publishedAt: '2026-01-01',
        start: '',
        end: '',
        paperIndex: indexPaper(source(p.fingerprint), ''),
      } as Version,
    ],
  }))
  return lib
}
it('P35 指纹识别两项研究与六稿，穿心莲 4 份，撤回声明与已撤回稿分开', () => {
  const lib = demo()
  const all = lib.items.map((i) => i.versions![0].paperIndex!)
  const filter = (study = '', edition = '', author = '', doi = '') =>
    all.filter((p) => matchesPaper(p, { study, edition, author, doi }))
  expect(new Set(all.map((p) => p.topic)).size).toBe(2)
  expect(filter()).toHaveLength(6)
  expect(filter('穿心莲')).toHaveLength(4)
  expect(filter('穿心莲', '已撤回')[0].edition).toBe('预印本 v1（已撤回）')
  expect(filter('', '撤回声明')).toHaveLength(1)
  expect(filter('', '正式版')).toHaveLength(2)
  expect(filter('穿心莲', '正式版', 'zhang', '10.5555/paper')).toHaveLength(1)
  expect(filter('四药', '正式版', 'unknown')).toHaveLength(0)
  expect(matchesPaper(undefined, { study: '', edition: '', author: '', doi: '' })).toBe(true)
})
it('P35 逐件透明区分缺件、原件缺失、未发布、解析失败和发布失败', () => {
  const lib = demo()
  expect(publicChecklist(lib).filter((p) => p.status === '已发布')).toHaveLength(6)
  for (const absent of papers) {
    const subset = { ...lib, items: lib.items.filter((i) => i.id !== absent.id) }
    expect(
      publicChecklist(subset)
        .filter((p) => p.status === '缺件')
        .map((p) => p.id),
    ).toEqual([absent.id])
  }
  const file = lib.items[0],
    v = file.versions![0]
  expect(
    paperState(lib, file, { hashes: [], latest: { [file.id]: { n: v.n, missing: true } } }),
  ).toBe('原件缺失')
  v.publishedAt = undefined
  v.stage = '等待准入'
  expect(paperState(lib, file)).toBe('未发布')
  v.stage = '处理失败'
  v.reason = '解析失败（本地模拟）'
  expect(paperState(lib, file)).toBe('解析失败')
  v.reason = '发布失败（本地模拟）'
  expect(paperState(lib, file)).toBe('发布失败')
  v.paperIndex = indexPaper(source('other'), '')
  expect(publicChecklist(lib)[0].status).toBe('缺件')
})
it('P35 同批和库内校验基于内容而非文件名', () => {
  expect(() => checkFingerprint('abc', ['abc'], [])).toThrow(/已存在内容相同/)
  expect(() => checkFingerprint('abc', [], ['abc'])).toThrow(/同批/)
  expect(() => checkFingerprint('abc', ['def'], ['xyz'])).not.toThrow()
})
it('P35 关闭定位或稿别提议只影响本次解析，模板切换清空专用配置', () => {
  const form = draft()
  form.name = '论文'
  const config = { ...initialConfig(), paperPages: false, paperKind: false, paperTables: false }
  form.config = config
  expect(validateDraft(form, []).research).toBeTruthy()
  form.research = true
  expect(validateDraft(form, [])).toEqual({})
  const p = source('test')
  expect(p.anchors.length).toBeGreaterThan(0)
  const reduced = applyPaperOptions(structuredClone(p), config)
  expect(reduced.anchors).toHaveLength(0)
  expect(reduced.fields.kind).toBe('待核验')
  expect(reduced.detected).toEqual(p.detected)
  expect(
    applyPaperOptions(structuredClone(p), { ...config, paperPages: true }).anchors.some(
      (a) => a.locator === 'Table 1',
    ),
  ).toBe(false)
  expect(withoutPaperOptions(config)).toEqual(initialConfig())
  expect(applyPaperOptions(structuredClone(p), initialConfig())).toEqual(p)
})
