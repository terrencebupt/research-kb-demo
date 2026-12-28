export function grade(
  c: unknown,
  plan: unknown,
  out: unknown,
  error?: string,
): {
  pass: boolean
  final: { tags: string[]; covered: number; correct: number; cited: number; missing: string[] }
}
