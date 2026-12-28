export const evidence: Record<
  string,
  {
    loc: string
    detail: string
    label: string
    rows?: string[][]
    cols?: string[]
    highlight?: number
    quote?: string
    excerpt?: string
    version: string
  }
>
export function sourceFor(id: string): {
  name: string
  title: string
  date: string
  venue: string
  doi: string
  withdrawn?: boolean
}
