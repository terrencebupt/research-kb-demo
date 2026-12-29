import { expect, it, vi } from 'vitest'
import { answerPreset } from '../../src/application/presetConsult'
import { openPreset, askPreset } from '../../src/application/researchPreset'
import { diagnose } from '../../src/domain/paperAudit'
const shelf = openPreset()
const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const authorize = async () => {}
it('模型不可用或引用不存在时保留本地原始证据，显式降级', async () => {
  for (const response of [
    new Response(null, { status: 503 }),
    Response.json({ order: ['E999'], model: 'test' }),
  ]) {
    const a = await answerPreset(
      shelf,
      { question },
      new AbortController().signal,
      authorize,
      async () => response,
    )
    expect(a.model).toBe('本地降级')
    expect(a.facts).toEqual(askPreset(shelf, { question }).facts)
    expect(a.selected).toEqual([])
  }
})
it('受限或取消时不发送，也不伪装成降级', async () => {
  const send = vi.fn()
  await expect(
    answerPreset(shelf, { question }, AbortSignal.abort(), authorize, send),
  ).rejects.toThrow()
  await expect(
    answerPreset(
      shelf,
      { question },
      new AbortController().signal,
      async () => {
        throw Error('受限')
      },
      send,
    ),
  ).rejects.toThrow('受限')
  expect(send).not.toHaveBeenCalled()
})
const origin = process.env.AIS_LIVE_ORIGIN
if (origin)
  it('已配置的本机代理实测两项研究', async () => {
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('仅可使用本机代理')
    for (const q of [question, '四药联合治疗能显著降低 28 天死亡率吗？']) {
      const a = await answerPreset(
        shelf,
        { question: q },
        new AbortController().signal,
        authorize,
        async (url, init) => {
          const headers = new Headers(init?.headers)
          headers.set('Origin', origin)
          return fetch(origin + String(url), { ...init, headers })
        },
      )
      const d = diagnose(shelf, { question: q, answer: a }, '原始回答')
      console.log(q, a.model, a.tokens, a.selected, d.valid, d.total, a.trace.at(-1))
      expect(a.selected.length).toBeGreaterThan(0)
      expect(a.tokens).toBeGreaterThan(0)
      expect(d.ok).toBe(true)
    }
  }, 90000)
