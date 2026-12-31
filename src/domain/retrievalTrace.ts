import type { Execution } from './paperExecution'
import type { Source } from './agents'

export const stages = [
  '请求与可用范围',
  '问题理解',
  '改写与检索计划',
  '原始召回',
  '去重与重排',
  '版本与治理',
  '证据筛选',
  '上下文构建',
] as const
type Field = string | number | boolean | string[] | undefined
export type Fields = Record<string, Field>
export type Evidence = Pick<
  Source,
  'library' | 'item' | 'v' | 'page' | 'index' | 'fingerprint' | 'anchorStart'
> & {
  extraction?: string
  study?: string
  edition?: string
  endpoint?: string
  metric?: string
  statistic?: string
  arm?: string
  window?: string
  summary?: boolean
}
export type Occurrence = {
  id: string
  via: string
  score?: number
  claim?: string
  reason?: string
  fact?: string
  excerpt?: string
  length?: number
}
export type Stage = {
  id: string
  number: number
  parents: string[]
  state: '完成' | '跳过' | '失败'
  started: number
  ended: number
  ms: number
  input: string[]
  output: Occurrence[]
  excluded: Occurrence[]
  fields: Fields
  expected: string
  difference: string
  reason?: string
  error?: string
}
export type Snapshot = {
  generation?: import('./generationTrace').Generation
  schema: 1
  run: string
  attempt: number
  retryOf?: string
  original?: string
  path: '科研' | '通用' | '回放'
  revision: number
  policy: string
  nodes: Stage[]
  evidence: Record<string, Evidence>
  truncated?: string
}
// Identity is independent of rank, citation ordinal, task and stage.
export const identity = (x: Evidence) =>
  JSON.stringify([
    x.library,
    x.item,
    x.v,
    x.fingerprint,
    x.extraction,
    x.page,
    x.anchorStart ?? x.index,
    x.endpoint,
    x.arm,
    x.metric,
  ])
const captures = new WeakMap<object, Retrieval>()
export const captureOf = (key: object) => captures.get(key)
export function transfer(from: object, to: object) {
  const current = captureOf(from)
  if (current) captures.set(to, current)
}
// Redact before the trace leaves the operation. Never serialize an entire prompt,
// agent configuration, user object, raw conversation or provider response.
export function safeText(value: string) {
  return value
    .replace(
      /(?:authorization|(?:x[-_])?api[-_]?key|password|(?:access[-_]|refresh[-_])?token|secret|密码|密钥)["']?\s*[:=：]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:bearer\s+|basic\s+)?[^\s,;，；}]+)/gi,
      '[已脱敏]',
    )
    .replace(/(?:\bbearer\s+|\bsk-)[^\s,;，；}]+/gi, '[已脱敏]')
    .replace(
      /[\w.+-]+@[\w.-]+\.[a-z]+|\b(?:86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}\b|\b\d{15,19}[xX]?\b/gi,
      '[已脱敏]',
    )
}
export function safeFields(fields: Fields): Fields {
  const clean: Fields = {}
  for (const [key, value] of Object.entries(fields)) {
    if (
      /^(?:authorization|(?:x[-_])?api[-_]?key|password|(?:access[-_]|refresh[-_])?token|secret|密码|密钥)$/i.test(
        key,
      )
    )
      continue
    clean[key] =
      typeof value === 'string'
        ? safeText(value)
        : Array.isArray(value)
          ? value.map(safeText)
          : value
  }
  return clean
}
const expectations = [
  '仅使用双方有权访问的有效资料',
  '仅继承仍有效的上文',
  '按启用的通道执行',
  '完整保留筛选前命中及次序',
  '说明合并、截断和排序变化',
  '核对稿件角色和治理限制',
  '逐项说明取舍或补入来源',
  '只传递保留的片段，遵守预算',
]
export class Retrieval {
  generation?: Snapshot['generation']
  shelf?: import('./paperQA').Shelf
  expectedShelf?: import('./paperQA').Shelf
  localStart?: ReturnType<typeof import('./generationTrace').tick>
  readonly evidence: Snapshot['evidence'] = {}
  readonly nodes: Stage[] = []
  private clock = performance.now()
  private start = Date.now()
  constructor(
    key: object,
    readonly path: Snapshot['path'],
  ) {
    captures.set(key, this)
  }
  add(e: Evidence, via: string, score?: number): Occurrence {
    const id = identity(e)
    this.evidence[id] ??= e
    return { id, via, score }
  }
  step(
    number: number,
    fields: Fields = {},
    output: Occurrence[] = [],
    options: {
      reason?: string
      error?: string
      difference?: string
      excluded?: Occurrence[]
      parents?: number[]
      input?: string[]
      expected?: string
    } = {},
  ) {
    const now = performance.now(),
      end = Date.now()
    const { reason, error } = options
    const prev = this.nodes.at(-1)
    const state = error ? '失败' : reason ? '跳过' : '完成'
    this.nodes.push({
      id: '',
      number,
      state,
      fields,
      output,
      reason: reason && safeText(reason),
      error: error && safeText(error),
      parents: (options.parents ?? (prev ? [prev.number] : [])).map(String),
      input: options.input ?? prev?.output.map((x) => x.id) ?? [],
      excluded: options.excluded ?? [],
      started: reason && !error ? end : this.start,
      ended: end,
      ms: reason && !error ? 0 : Math.round((now - this.clock) * 1000) / 1000,
      expected: options.expected ?? expectations[number - 1],
      difference: safeText(options.difference ?? reason ?? '未单独判定'),
    })
    this.start = end
    this.clock = now
  }
  skip(reason: string, until = 8) {
    while (this.nodes.length < until) this.step(this.nodes.length + 1, {}, [], { reason })
  }
  freeze(run: Execution, attempt = 1, retryOf?: string): Snapshot {
    if (this.nodes.length < 8) {
      this.step(this.nodes.length + 1, {}, [], {
        error: 'STAGE_INTERRUPTED',
        reason: '本步骤执行中断，输出不完整',
      })
      this.skip('上游执行中断')
    }
    const id = (n: string | number) => run.id + '/N0' + n
    return {
      generation: this.generation,
      schema: 1,
      run: run.id,
      attempt,
      retryOf,
      original: this.path === '回放' ? run.parent : undefined,
      path: this.path,
      revision: run.revision,
      policy:
        run.policy ??
        (this.path === '回放'
          ? '沿用原答'
          : this.path === '科研'
            ? '科研证据核验 v1'
            : '通用规则 v1'),
      // N02 在研究匹配后补齐实际研究。封存时再复制并脱敏，保留完整的归因依据。
      nodes: this.nodes.map((n) => ({
        ...n,
        fields: safeFields(n.fields),
        id: id(n.number),
        parents: n.parents.map(id),
      })),
      evidence: this.evidence,
    }
  }
}

export function contextEntry(x: Occurrence, text: string, claim?: string): Occurrence {
  return { ...x, claim, excerpt: safeText(text), length: text.length }
}
export function difference(input: Occurrence[], output: Occurrence[], reason: string) {
  const kept = new Set(output.map((x) => x.id))
  return input.filter((x) => !kept.has(x.id)).map((x) => ({ ...x, reason }))
}
// One execution, one immutable envelope. Do not silently turn an oversized set into zero hits.
export function bounded(snapshot: Snapshot, limit = 256 * 1024): Snapshot {
  const bytes = (s: Snapshot) => new TextEncoder().encode(JSON.stringify(s)).length
  if (bytes(snapshot) <= limit) return snapshot
  const copy = structuredClone(snapshot)
  copy.truncated = '容量限制，省略片段正文'
  for (const node of copy.nodes)
    for (const x of node.output) {
      delete x.excerpt
      delete x.fact
    }
  if (bytes(copy) <= limit) return copy
  copy.truncated = '容量限制，各阶段仅保留前段，生成与评分明细已省略，不能据此断定未命中'
  delete copy.generation
  for (let size = 32; size >= 1; size = Math.floor(size / 2)) {
    const ids = new Set<string>()
    for (const n of copy.nodes) {
      if (size === 32)
        n.fields = { 原输入: n.input.length, 原输出: n.output.length, 原排除: n.excluded.length }
      n.input = n.input.slice(0, size)
      n.output = n.output.slice(0, size)
      n.excluded = n.excluded.slice(0, size)
      for (const x of [...n.input, ...n.output.map((x) => x.id), ...n.excluded.map((x) => x.id)])
        ids.add(x)
    }
    copy.evidence = Object.fromEntries(Object.entries(copy.evidence).filter(([id]) => ids.has(id)))
    if (bytes(copy) <= limit) return copy
  }
  throw Error('TRACE_CAPACITY')
}
