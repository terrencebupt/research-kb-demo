import { askPreset, presetId } from './researchPreset'
import { consult, type Ask } from './paperQuestions'
import type { PaperAnswer, Shelf } from '../domain/paperQA'
import type { Prompt } from '../domain/paperAudit'

// Only interactive questions may fall back. Batch scoring always records upstream failures.
export async function answerPreset(
  shelf: Shelf,
  input: Prompt,
  signal: AbortSignal,
  authorize: (x: Ask, plan: PaperAnswer) => Promise<void>,
  transport = fetch,
) {
  const plan = askPreset(shelf, input)
  const x = { ...input, library: presetId, remote: true }
  await authorize(x, plan)
  return consultInteractive(plan, x, signal, transport)
}

export async function consultInteractive(
  plan: PaperAnswer,
  x: Ask,
  signal?: AbortSignal,
  transport = fetch,
) {
  signal?.throwIfAborted()
  try {
    return await consult(plan, x, signal, transport)
  } catch (err) {
    signal?.throwIfAborted()
    const local = structuredClone(plan)
    local.model = '本地降级'
    local.trace.push(
      '本次仅使用本地证据 · ' +
        (err instanceof SyntaxError ? '响应格式异常' : (err as Error).message),
    )
    return local
  }
}
