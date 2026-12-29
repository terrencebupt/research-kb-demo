import type { PaperAnswer, Question } from './paperQA'

export type Origin = '正式' | '调试' | '评测'
type NodeState = '完成' | '跳过' | '失败' | '取消' | '降级' | '拦截'
type Step = { name: string; state: NodeState; detail: string }
export type Execution = {
  id: string
  answerId?: string
  parent?: string
  policy?: string
  evidence?: {
    id: string
    page: number
    v: number
    metric: string
    start?: number
    fingerprint?: string
  }[]
  origin: Origin
  started: number
  elapsed: number
  revision: number
  state: NodeState
  nodes: Step[]
  selected?: string[]
  restored?: string[]
  final?: string[]
  error?: string
  request?: {
    id: string
    ms: number
    model?: string
    tokens?: number
    http?: number
    upstream: '已响应' | '未调用' | '未知'
  }
}

export function beginExecution(a: PaperAnswer, origin: Origin, parent?: string): Execution {
  return {
    id: crypto.randomUUID(),
    origin,
    parent,
    started: Date.now(),
    elapsed: 0,
    revision: a.revision,
    state: '完成',
    policy: '科研证据核验 v1',
    evidence: a.facts.map(({ id, source, metric }) => ({
      id,
      metric,
      page: source.page,
      v: source.v,
      start: source.anchorStart,
      fingerprint: source.fingerprint,
    })),
    nodes: [
      ...a.trace.map((detail) => ({ name: '本地规则', state: '完成' as const, detail })),
      {
        name: '证据筛选',
        state: '完成',
        detail: a.facts.map((f) => f.id).join('、') || '无可用证据',
      },
    ],
  }
}
export function finishExecution(e: Execution, a: PaperAnswer, x: Question) {
  if (!e.request)
    e.nodes.push({ name: '模型核验', state: '跳过', detail: x.remote ? '无可用证据' : '本地规则' })
  if (a.selected.length) {
    e.selected = [...a.selected]
    e.restored = a.facts.filter((f) => !a.selected.includes(f.id)).map((f) => f.id)
    e.nodes.push(
      { name: '原始选择', state: '完成', detail: e.selected.join('、') },
      {
        name: '证据补齐',
        state: e.restored.length ? '完成' : '跳过',
        detail: e.restored.join('、') || '无需补齐',
      },
    )
  }
  e.answerId = crypto.randomUUID()
  e.final = a.facts.map((f) => f.id)
  e.nodes.push({ name: '最终输出', state: '完成', detail: e.final.join('、') || '无证据回答' })
  e.elapsed = Date.now() - e.started
  a.execution = e
  return a
}
export function stopExecution(
  e: Execution,
  code: 'CANCELLED' | 'ACCESS_CHANGED' | 'STALE' | 'REJECTED',
) {
  if (e.error === code) return e
  e.error = code
  e.state = code === 'CANCELLED' ? '取消' : '拦截'
  delete e.answerId
  delete e.final
  e.nodes = e.nodes.filter((n) => n.name !== '最终输出')
  e.nodes.push({ name: '终止执行', state: e.state, detail: code })
  e.elapsed = Date.now() - e.started
  return e
}
export function modelState(e: Execution) {
  if (!e.request || e.request.upstream === '未调用') return '未调用模型'
  if (e.request.upstream === '未知') return '上游调用状态未知'
  return e.request.model || '上游已响应'
}
