// Frozen P17 comparison fixture. Never loaded by the application.
import type { PaperAnswer, PaperContext, Shelf } from '../../src/domain/paperQA'
import { askPreset } from '../../src/application/researchPreset'

type ThreadStore = Pick<Storage, 'getItem' | 'setItem'>
export type Turn = { q: string; a: PaperAnswer }
export type Thread = { id: string; work: string; turns: Turn[] }
export const newThread = (work = ''): Thread => ({ id: crypto.randomUUID(), work, turns: [] })
export function previousScope(turns: Turn[]): PaperContext | undefined {
  const previous = turns.at(-1)?.a
  return previous?.facts.length ? previous.scope : undefined
}
// Store prompts only in this tab. Recreate all public citations from the current verified snapshot.
export function persistThreads(store: ThreadStore, key: string, items: Thread[], active: string) {
  const threads = items
    .filter((t) => t.turns.length)
    .slice(0, 20)
    .map((t) => ({
      id: t.id,
      work: t.work,
      questions: t.turns.map((x) => x.q),
    }))
  store.setItem(key, JSON.stringify({ threads, active }))
}
export function loadThreads(store: ThreadStore, key: string, shelf: Shelf) {
  const data = JSON.parse(store.getItem(key) || '{}')
  const items: Thread[] = []
  if (Array.isArray(data.threads))
    for (const t of data.threads.slice(0, 20)) {
      if (
        !t ||
        typeof t.id !== 'string' ||
        typeof t.work !== 'string' ||
        !Array.isArray(t.questions) ||
        !t.questions.length ||
        t.questions.length > 50 ||
        items.some((x) => x.id === t.id)
      )
        continue
      const turns: Turn[] = []
      for (const q of t.questions) {
        if (typeof q !== 'string' || !q.trim() || q.length > 500) break
        turns.push({
          q,
          a: askPreset(shelf, { question: q, work: t.work, previous: previousScope(turns) }),
        })
      }
      if (turns.length === t.questions.length) items.push({ id: t.id, work: t.work, turns })
    }
  return { items, active: items.find((t) => t.id === data.active) || newThread() }
}
