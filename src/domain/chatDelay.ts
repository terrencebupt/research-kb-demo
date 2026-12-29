/** Minimum visible reply time, shared by local chat and paper chat. */
export const replyDelayMs = 760

// Count work already done. Slow requests incur no extra delay.
export function waitForReply(started: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const remaining = replyDelayMs - (performance.now() - started)
  if (remaining <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, Math.ceil(remaining))
    function stop() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
  })
}
