import { describe, expect, it } from 'vitest'
import { draft, kbView, knowledgeSeed, types } from '../../src/domain/knowledge'
import { applyKnowledge } from '../../src/domain/knowledgeCommands'
const day = '2026-12-28'
describe('科研模板与 v2 库兼容', () => {
  it('默认关闭，显式创建后可刷新，不改变旧库与访问范围', () => {
    const k = knowledgeSeed(),
      old = structuredClone(k.libraries)
    applyKnowledge(
      k,
      'a',
      { op: 'create', id: 'paper', draft: { ...draft(), name: '论文库', research: true } },
      day,
    )
    expect(k.libraries.slice(0, -1)).toEqual(old)
    const saved = structuredClone(k)
    const l = kbView(saved, 'a').libraries.find((l) => l.id === 'paper')
    expect(l).toMatchObject({ type: types[0], research: true, items: [] })
    expect(kbView(saved, 'b').libraries.some((x) => x.id === 'paper')).toBe(false)
  })
  it.each([types[1], types[2]])('不能对 %s 启用', (type) => {
    const k = knowledgeSeed()
    expect(() =>
      applyKnowledge(
        k,
        'a',
        { op: 'create', id: 'wrong', draft: { ...draft(), type, name: 'x', research: true } },
        day,
      ),
    ).toThrow(/通用/)
  })
  it('既有库仅管理者可启停，版本、权限、配置不改动，并发更新被拒', () => {
    const k = knowledgeSeed(),
      l = k.libraries[0]
    const prior = structuredClone(l)
    const { name, intro, category, tags } = l
    const change = (research: boolean, revision = l.revision, role: 'a' | 'editor' = 'a') =>
      applyKnowledge(
        k,
        role,
        {
          op: 'change',
          id: l.id,
          revision,
          intent: { op: 'describe', research, name, intro, category, tags },
        },
        day,
      )
    expect(() => change(true, l.revision, 'editor')).toThrow()
    change(true)
    expect(l.research).toBe(true)
    expect(() => change(false, prior.revision)).toThrow(/更新/)
    change(false)
    expect(l.research).toBeUndefined()
    expect(l.items).toEqual(prior.items)
    expect(l.config).toEqual(prior.config)
    expect(l.grants).toEqual(prior.grants)
  })
})
