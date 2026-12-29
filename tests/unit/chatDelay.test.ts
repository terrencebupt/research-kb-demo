import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { replyDelayMs, waitForReply } from '../../src/domain/chatDelay'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
})
afterEach(() => {
  vi.useRealTimers()
})

it('把本地核验耗时计入等待时间，在 0.5 至 1 秒之间交付', async () => {
  expect(replyDelayMs).toBeGreaterThanOrEqual(500)
  expect(replyDelayMs).toBeLessThanOrEqual(1000)
  const start = performance.now()
  vi.advanceTimersByTime(250)
  const deliver = vi.fn()
  const pending = waitForReply(start, new AbortController().signal).then(deliver)
  await vi.advanceTimersByTimeAsync(replyDelayMs - 251)
  expect(deliver).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await pending
  expect(deliver).toHaveBeenCalledTimes(1)
})

it('慢请求返回后直接交付，不叠加额外等待', async () => {
  const start = performance.now()
  vi.advanceTimersByTime(1500)
  const ready = waitForReply(start, new AbortController().signal)
  expect(vi.getTimerCount()).toBe(0)
  await expect(ready).resolves.toBeUndefined()
})

it('停止立即取消定时器，已取消的请求无法再次进入等待', async () => {
  const controller = new AbortController()
  const ready = waitForReply(performance.now(), controller.signal)
  vi.advanceTimersByTime(400)
  controller.abort()
  await expect(ready).rejects.toBe(controller.signal.reason)
  expect(vi.getTimerCount()).toBe(0)
  expect(() => waitForReply(performance.now(), controller.signal)).toThrow(controller.signal.reason)
})
