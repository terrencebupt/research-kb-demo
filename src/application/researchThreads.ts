// P8–P16 persisted prompts only. Never invoke a planner to reconstruct a missing answer.
export function readLegacyQuestions(store: Pick<Storage, 'getItem'>, key: string) {
  const items: { id: string; questions: string[] }[] = []
  try {
    const data = JSON.parse(store.getItem(key) || '{}')
    if (Array.isArray(data?.threads))
      for (const t of data.threads.slice(0, 20)) {
        if (
          typeof t?.id !== 'string' ||
          items.some((item) => item.id === t.id) ||
          !Array.isArray(t.questions) ||
          !t.questions.length ||
          t.questions.length > 50 ||
          !t.questions.every((q: unknown) => typeof q === 'string' && q.trim() && q.length <= 500)
        )
          continue
        items.push({ id: t.id, questions: t.questions })
      }
  } catch {
    return []
  }
  return items
}
