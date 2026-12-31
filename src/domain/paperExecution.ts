import { auditDelivery, tick } from './generationTrace'
import { textOf } from './paperQA'
import { safeText, transfer } from './retrievalTrace'
import type { PaperAnswer, Question } from './paperQA'

export type Origin = '正式' | '调试' | '评测'
type NodeState = '完成' | '跳过' | '失败' | '取消' | '降级' | '拦截'
export type Step = {
  input?: string
  reason?: string
  ms?: number
  name: string
  state: NodeState
  detail: string
}
export type Execution = {
  retrievalVersion?: 1
  presentationMs?: number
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
    purpose?: '证据审核' | '受约束生成'
    id: string
    ms: number
    model?: string
    tokens?: number
    http?: number
    upstream: '已响应' | '未调用' | '未知'
  }
}

export type RecordStep = (name: string, input: string, detail: string, state?: NodeState) => void
export function recorder(run: Execution): RecordStep {
  let last = performance.now()
  return (name, input, detail, state = '完成') => {
    const now = performance.now()
    run.nodes.push({
      name,
      input: safeText(input),
      detail: safeText(detail),
      state,
      ms: Math.round((now - last) * 100) / 100,
      ...(state === '失败' ? { reason: safeText(detail) } : {}),
    })
    last = now
  }
}
export function beginExecution(a: PaperAnswer, origin: Origin, parent?: string): Execution {
  const run: Execution = {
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
      ...a.trace.map((detail) => ({
        name: '本地规则',
        state: '完成' as const,
        detail: safeText(detail),
      })),
      {
        name: '证据筛选',
        state: '完成',
        detail: a.facts.map((f) => f.id).join('、') || '无可用证据',
      },
    ],
  }
  transfer(a, run)
  return run
}
export function finishExecution(e: Execution, a: PaperAnswer, x: Question) {
  const validationStart = tick()
  if (!e.request)
    e.nodes.push({
      name: '模型核验',
      input: x.remote ? '申请模型核验' : '本地模式',
      state: '跳过',
      detail: x.remote ? '无可用证据' : '本地规则',
    })
  const finish = recorder(e)
  if (a.selected.length) {
    e.selected = [...a.selected]
    e.restored = a.facts.filter((f) => !a.selected.includes(f.id)).map((f) => f.id)
    finish('原始选择', a.facts.map((f) => f.id).join('、'), e.selected.join('、'))
    finish(
      '证据补齐',
      e.selected.join('、'),
      e.restored.join('、') || '无需补齐',
      e.restored.length ? '完成' : '跳过',
    )
  } else if (e.request?.purpose === '受约束生成')
    finish(
      '正文校验',
      '冻结证据',
      a.delivery?.method === '受约束生成' ? '已核对正文和引用' : '生成未通过，使用规则回答',
    )
  else if (e.origin === '评测' || e.origin === '调试')
    finish('证据补齐', '本地证据', '没有模型选证结果', '跳过')
  e.answerId = crypto.randomUUID()
  e.final = a.facts.map((f) => f.id)
  finish('最终输出', a.basis?.range || '当前范围', e.final.join('、') || '无证据回答')
  e.elapsed = Date.now() - e.started
  auditDelivery(e, a, textOf(a), validationStart)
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
