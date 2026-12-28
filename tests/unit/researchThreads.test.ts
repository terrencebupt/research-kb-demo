import { expect, it } from 'vitest'
import {
  newThread,
  loadThreads,
  persistThreads,
  previousScope,
} from '../../src/application/researchThreads'
import { askPreset, openPreset } from '../../src/application/researchPreset'
const shelf = openPreset()
function discussion(work = '') {
  const t = newThread(work)
  function send(q: string) {
    const a = askPreset(shelf, { question: q, previous: previousScope(t.turns), work })
    t.turns.push({ q, a })
    return a
  }
  return { t, send }
}
const first = '穿心莲提取物真能显著减少肺炎的发生吗？'
it('连续追问保留研究与终点，纠正正式版的错误数值', () => {
  const { send } = discussion()
  const a = send(first)
  expect(a.summary).toContain('未达到统计显著性')
  expect(a.facts.map((x) => x.source.page)).toEqual([3, 12, 1])
  const reason = send('为什么两个版本的 P 值不一样？')
  expect(reason.summary).toContain('统计分析有误')
  expect(reason.facts[2].source.item).toBe('B.notice.v2')
  const old = send('那只看最早的预印本，它当时的结论是什么？')
  expect(old.facts.map((f) => f.source.item)).toEqual(['B.pre.v1', 'B.notice.v2'])
  expect(old.notice.join()).toContain('撤回')
  const fixed = send('所以正式版已经证明了有效，P 值是 0.039，对吗？')
  expect(fixed.facts.map((f) => f.value?.[0])).toEqual([0.112, 0.039, undefined])
  expect(fixed.summary).toContain('来自预印本')
  expect(send('只看正式版').facts.map((f) => f.source.item)).toEqual(['B.journal'])
})
it('只切指标、切研究及限定研究不会误用上文', () => {
  const { send } = discussion()
  send(first)
  expect(
    send('那 CRP 呢？')
      .facts.slice(0, 2)
      .map((f) => f.value),
  ).toEqual([[0.023], [0.023]])
  expect(send('换到四药联合治疗，28天死亡率呢？').facts[0].metric).toBe('HR')
  expect(send('只看正式版').facts.map((x) => x.source.item)).toEqual(['A.journal', 'A.journal'])
  expect(send('那为什么撤回？').facts).toHaveLength(0)
  expect(discussion().send('那正式版呢？').facts).toHaveLength(0)
  expect(discussion('A.pre.v1').send(first).facts).toHaveLength(0)
})
it('无法从已有材料推断的结论应停止回答', () => {
  const { send } = discussion()
  send(first)
  expect(send('它有副作用吗？').facts).toHaveLength(0)
  expect(send('四药联合治疗怎么吃？').facts).toHaveLength(0)
  expect(send('穿心莲肺炎研究使用的是什么检验方法？').facts).toHaveLength(0)
})
it('恢复会话时只信任问题，重新计算出处，删除和隔离不串会话', () => {
  const data = new Map<string, string>()
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  }
  const { send, t } = discussion()
  send(first)
  send('那只看初稿呢？')
  persistThreads(store, 'a', [t], t.id)
  expect(data.get('a')).not.toContain('https://')
  expect(loadThreads(store, 'b', shelf).items).toHaveLength(0)
  const restored = loadThreads(store, 'a', shelf)
  expect(restored.active.turns[1].a.facts[0].source.path).toContain('21259912.full.pdf#page=12')
  persistThreads(store, 'a', [], '')
  expect(loadThreads(store, 'a', shelf).items).toHaveLength(0)
})
