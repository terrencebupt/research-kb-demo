export function score(
  c: unknown,
  fault?: unknown,
  out?: unknown,
): {
  output: {
    message: string
    claims: { id: string; text: string; dest: string | null; measure: string }[]
  }
  pass: boolean
  errors: string[]
  quality: { answer: boolean; reasons: string[]; covered: number; correct: number; cited: number }
}
export const errors: Record<string, string>
