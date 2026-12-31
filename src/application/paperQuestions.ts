import { safeText } from '../domain/retrievalTrace'
import { outlineFor, validateDraft, type DraftCheck } from '../domain/paperGeneration'
import { auditResponse, requestAudit, generationResponse, tick } from '../domain/generationTrace'
import {
  beginExecution,
  finishExecution,
  stopExecution,
  type Execution,
} from '../domain/paperExecution'
import { askPreset, openPreset, presetId } from './researchPreset'
import { isPages } from '../infra/paths'
import { activityKind, executionCall } from '../domain/consumption'
import { access, agents, bound, type Turn } from '../domain/agents'
import { libraryLevel } from '../domain/knowledge'
import type { Meta, Role } from '../domain/model'
import { planPaper, textOf, type Question, type PaperAnswer } from '../domain/paperQA'
import { sensitiveHit } from '../domain/system'
import type { ReadTable, WriteTable } from '../infra/database'
import { usable } from './agentSources'
import { applyAgent } from './agents'
import { paperShelf } from './paperLinks'
import { captureAnswer, isB01, referenceFor, regressionSet } from '../domain/paperTurnRecord'
import type { Dataset } from '../domain/evaluations'

export type Ask = Question & {
  agent?: { parent?: string; id: string; thread: string; channel: Turn['channel']; version: number }
}
export async function prepareQuestion(m: Meta, t: ReadTable | WriteTable, r: Role, x: Ask) {
  if (!x.question.trim() || x.question.length > 500) throw Error('请输入 1 至 500 字的问题')
  const hit = sensitiveHit(m, x.question)
  if (hit?.input) throw Error(hit.reply || '输入包含受限词')
  if (hit?.web && x.remote) throw Error('该问题仅允许本地核验')
  const agent = x.agent
  const app = agent && agents(m).find((a) => a.id === agent.id)
  if (agent) {
    const { thread, channel } = agent
    const history = app?.turns.filter((t) => t.thread === thread) || []
    if (history.some((t) => t.user !== r || t.channel !== channel || t.state === '等待中'))
      throw Error('会话已变化，请重新打开')
    if (agent.parent !== undefined && agent.parent !== (history.at(-1)?.id ?? ''))
      throw Error('会话已有新回答，请刷新后重试')
  }
  if (x.library === presetId || app?.preset) {
    const live = app?.versions.at(-1)?.config
    if (
      x.library !== presetId ||
      !agent?.thread ||
      app?.preset !== 'papers' ||
      !access(app, r) ||
      agent.version !== app.versions.length ||
      !live?.rag ||
      !bound(live).includes(presetId) ||
      agent.channel !== '站内'
    )
      throw Error('示范应用版本或授权已变化，请重新打开')
    const answer = askPreset(openPreset(), x)
    checkTransfer(m, x, answer)
    return answer
  }
  const l = m.knowledge.libraries.find((l) => l.id === x.library)
  if (!l?.research || !usable(m, r, l.id)) throw Error('科研知识库不可用')
  let owner = r
  if (x.agent) {
    const { thread, channel, version } = x.agent
    const a = app
    const live = a?.versions.at(-1)?.config
    if (
      !thread ||
      !a ||
      a.kind !== '对话' ||
      !access(a, r) ||
      a.versions.length !== version ||
      !live?.rag ||
      !bound(live).includes(l.id) ||
      !usable(m, a.owner, l.id) ||
      !(
        channel === '站内' ||
        (a.sdk && (channel === 'SDK' || (channel === '预览' && access(a, r) >= 2)))
      )
    )
      throw Error('应用版本、来源或渠道不可用，请刷新')
    owner = a.owner
  } else if (libraryLevel(l, r) < 5) throw Error('无调试权限')
  const shelf = await paperShelf(m, t, r, l.id, owner)
  const answer = planPaper(shelf, l.name, x)
  if (!answer.facts.length) {
    answer.title = ''
    answer.scope = undefined
  }
  if (agent) {
    // A single-version response must not retain the title of another manuscript.
    const cited = shelf.editions.find((e) => e.id === answer.facts[0]?.source.item)
    if (cited) answer.title = cited.fields.title || cited.name
    answer.record = captureAnswer(shelf, answer)
  }
  checkTransfer(m, x, answer)
  return answer
}
export function checkTransfer(m: Meta, x: Ask, answer: PaperAnswer) {
  const hit = sensitiveHit(m, x.question)
  if (hit?.input || (hit?.web && x.remote)) throw Error('该问题受限')
  if (
    x.remote &&
    (answer.facts.some((f) => sensitiveHit(m, [f.text, f.label, f.source.quote].join(' '))) ||
      (x.generate && sensitiveHit(m, JSON.stringify(outlineFor(answer)))))
  )
    throw Error('原文含受限词，请使用本地模式')
}
export function modelInput(question: string, a: PaperAnswer) {
  return {
    question: safeText(question),
    evidence: a.facts.map(({ id, label, text, source }) => ({
      id,
      version: safeText(label),
      fact: safeText(text),
      quote: safeText(source.quote),
    })),
  }
}
const focus = {
  method: '统计口径',
  significance: '显著性',
  history: '撤回历史',
  source: '数字出处',
  counts: '事件数',
  facts: '逐条核验',
}
export function traceFor(a: PaperAnswer, x: Ask) {
  return beginExecution(
    a,
    x.agent && ['站内', 'SDK'].includes(x.agent.channel) ? '正式' : '调试',
    x.agent?.parent || undefined,
  )
}
class ModelError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
// Keep only protocol fields. Provider text, request headers and arbitrary error strings
// never become part of a persisted execution.
function safeOrder(order: unknown): string[] | undefined {
  return Array.isArray(order) &&
    order.length <= 15 &&
    order.every((id) => typeof id === 'string' && /^E[0-9]{1,4}$/.test(id))
    ? order
    : undefined
}
export async function consult(
  a: PaperAnswer,
  x: Ask,
  signal?: AbortSignal,
  transport = fetch,
  e = traceFor(a, x),
) {
  signal?.throwIfAborted()
  const answer = structuredClone(a)
  if (!x.remote || !a.facts.length) {
    if (x.remote) answer.model = '证据不足 · 未调用模型'
    return finishExecution(e, answer, x)
  }
  if (isPages) throw Error('在线体验仅支持浏览器本地核验')
  const prepare = tick()
  const outline = x.generate ? outlineFor(a) : undefined
  if (outline && !outline.length) throw Error('证据提纲不可用，未发起生成')
  const operation = x.generate ? '受约束生成' : '模型核验'
  let check: DraftCheck | undefined
  const request: NonNullable<Execution['request']> = {
    id: crypto.randomUUID(),
    ms: 0,
    upstream: '未知',
    purpose: x.generate ? '受约束生成' : '证据审核',
  }
  e.request = request
  const payload = JSON.stringify({
    ...modelInput(x.question, a),
    ...(outline ? { mode: 'generate', outline } : {}),
  })
  requestAudit(e, x.question, a, prepare, outline)
  const auditStart = tick()
  let recorded = false
  const start = performance.now()
  try {
    let res: Response
    try {
      res = await transport('/api/paper-model', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'X-Paper-Client': '1' },
        body: payload,
      })
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError')
        throw new ModelError('TIMEOUT', '模型核验超时，请重试')
      throw new ModelError('NETWORK', '无法连接模型服务，请检查网络或切换到本地核验')
    }
    request.http = res.status
    signal?.throwIfAborted()
    const body = await res.json().catch(() => null)
    signal?.throwIfAborted()
    if ([400, 403, 413, 429, 503].includes(res.status)) request.upstream = '未调用'
    if (res.ok || (res.status === 502 && ['format', 'upstream', 'evidence'].includes(body?.error)))
      request.upstream = '已响应'
    if (request.upstream === '已响应') {
      if (
        typeof body?.model === 'string' &&
        /^[a-zA-Z0-9._:/-]{1,80}$/.test(body.model) &&
        !/^(sk-|bearer|api[_-]?key)/i.test(body.model)
      )
        request.model = body.model
      if (Number.isSafeInteger(body?.tokens) && body.tokens > 0) request.tokens = body.tokens
      if (!outline) e.selected = safeOrder(body?.order)
    }
    if (!res.ok) {
      const message: Record<number, string> = {
        429: '模型服务繁忙，请稍后重试',
        503: '服务端未配置模型，请选择本地模式',
        504: '模型核验超时，请重试',
      }
      if (res.status === 502 && body?.error === 'evidence')
        throw new ModelError('INVALID_EVIDENCE', '模型返回的出处无效，已拦截')
      throw new ModelError(
        'HTTP_' + res.status,
        message[res.status] || '模型调用或证据校验失败，可重试或选择本地模式',
      )
    }
    if (!body || !request.model) throw new ModelError('FORMAT', '响应格式异常')
    if (outline && answer.delivery) {
      if (body.finish !== 'stop') throw new ModelError('FORMAT', '未收到完整的生成正文')
      check = validateDraft(a, outline, body.paragraphs)
      if (!check.paragraphs)
        throw new ModelError('UNSUPPORTED_DRAFT', check.error || '正文校验失败')
      answer.delivery.paragraphs = check.paragraphs
      answer.delivery.method = '受约束生成'
      answer.model = request.model
      answer.tokens = request.tokens ?? 0
      answer.trace.push(check.repair || '模型正文已逐段核对证据与引用')
      generationResponse(e, auditStart, check)
      recorded = true
      e.nodes.push({ name: operation, state: '完成', detail: answer.model })
      return finishExecution(e, answer, x)
    }
    const order = e.selected
    if (
      !order?.length ||
      order.some((id) => !a.facts.some((f) => f.id === id)) ||
      new Set(order).size !== order.length
    )
      throw new ModelError('INVALID_EVIDENCE', '模型返回的出处无效，已拦截')
    if (answer.delivery) answer.delivery.method = '模型审核证据，规则成文'
    answer.selected = order
    answer.model = request.model
    answer.tokens = request.tokens ?? 0
    const key = body.focus
    auditResponse(
      e,
      auditStart,
      typeof key === 'string' && Object.hasOwn(focus, key) ? key : undefined,
      ['stop', 'length', 'content_filter', 'tool_calls'].includes(body.finish)
        ? body.finish
        : undefined,
    )
    recorded = true
    e.nodes.push({ name: '模型核验', state: '完成', detail: answer.model })
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
    // 模型可调整同稿内的证据顺序，不可覆盖原文、稿别优先级或删除必需证据。
    answer.facts.sort((u, v) => (u.source.item === v.source.item ? rank(u.id) - rank(v.id) : 0))
    answer.trace.push(
      '模型核验 · ' +
        (focus[key as keyof typeof focus] || '逐条核验') +
        ' · 选择 ' +
        order.join('、'),
    )
    const missing = a.facts.filter((f) => !order.includes(f.id))
    if (missing.length) answer.trace.push('补齐模型漏选证据 ' + missing.map((f) => f.id).join('、'))
    return finishExecution(e, answer, x)
  } catch (err) {
    if (signal?.aborted) {
      stopExecution(e, 'CANCELLED')
      signal.throwIfAborted()
    }
    const error = err instanceof ModelError ? err : new ModelError('FORMAT', '响应格式异常')
    e.error = error.code
    e.state = '失败'
    e.nodes.push({ name: operation, state: '失败', detail: error.code })
    if (e.selected)
      e.nodes.push({ name: '原始选择', state: '拦截', detail: e.selected.join('、') || '空' })
    throw error
  } finally {
    if (!recorded) {
      if (outline) generationResponse(e, auditStart, check)
      else auditResponse(e, auditStart)
    }
    request.ms = Math.round(performance.now() - start)
    const step = e.nodes.find((n) => n.name === operation)
    if (step) {
      step.input = a.facts.map((f) => f.id).join('、')
      step.ms = request.ms
      if (e.error) step.reason = e.error
    }
    e.elapsed = Date.now() - e.started
  }
}
export function accountDebug(m: Meta, r: Role, library: string, e: Execution) {
  const c = executionCall(e, null)
  if (!c || m.paperDebugCalls?.some((v) => v.id === c.id)) return
  c.guard = { library, owner: r, access: m.knowledge.accessRevision, revision: e.revision }
  ;(m.paperDebugCalls ??= []).push(c)
  m.seq++
}
// Bind after planning, in the same write transaction as the turn. A benchmark
// must never supply an answer or fill a gap in the active library's evidence.
export async function linkQuestion(m: Meta, t: WriteTable, r: Role, x: Ask, a: PaperAnswer) {
  if (!a.record || !x.agent || !isB01(x.question) || x.agent.channel === '预览') return
  const owner = m.agents?.find((v) => v.id === x.agent?.id)?.owner
  if (!owner) return
  const key = [m.epoch, 'evaluations', owner, 'index']
  const catalog: { datasets: Dataset[]; tasks: unknown[] } = (await t('meta').get(key)) ?? {
    datasets: [],
    tasks: [],
  }
  let d = catalog.datasets.find(
    (d) =>
      d.kind === '科研' &&
      d.library === x.library &&
      d.rows.some((c) => c.id === 'B01' && c.trial?.original && isB01(c.question)),
  )
  // Upgrade a pre-P28 installation only in the owner's transaction.
  if (!d && m.paperInstall?.library === x.library && owner === 'a' && r === owner) {
    d = regressionSet(x.library)
    catalog.datasets.push(d)
    await t('meta').put(catalog, key)
  }
  const trial = d?.rows.find((row) => row.id === 'B01')?.trial
  if (d && trial) a.record.standard = referenceFor(d, trial, a)
}
export function saveQuestion(m: Meta, r: Role, x: Ask, answer: PaperAnswer) {
  if (!answer.execution) finishExecution(traceFor(answer, x), answer, x)
  const execution = answer.execution!
  if (!x.agent) {
    if (execution.origin === '正式') throw Error('正式回答不能重复计入调试')
    if (!(m.paperDebugRuns ??= []).some((v) => v.id === execution.id)) {
      m.paperDebugRuns.push({
        id: execution.id,
        at: execution.started,
        kind: activityKind(execution),
        request: execution.request,
        guard: {
          library: x.library,
          owner: r,
          access: m.knowledge.accessRevision,
          revision: execution.revision,
        },
      })
      m.seq++
    }
    accountDebug(m, r, x.library, execution)
    return
  }
  if (
    !execution.answerId ||
    agents(m).some((a) => a.turns.some((t) => t.answerId === execution.answerId))
  )
    throw Error('回答已保存或已失效')
  const { id, thread, channel } = x.agent
  for (const f of answer.facts) {
    f.source.paperApp = id
    if (answer.record) f.source.paperArchive = true
  }
  const turn = crypto.randomUUID()
  const msg = applyAgent(
    m,
    r,
    { op: 'send', id, thread, channel, turn, question: x.question },
    Date.now(),
    'paper',
  )
  const t = agents(m)
    .find((a) => a.id === id)
    ?.turns.find((t) => t.id === turn)
  if (!t) throw Error(msg || '提交失败')
  Object.assign(t, {
    paper: answer,
    paperWork: x.work,
    answer: textOf(answer),
    sources: answer.facts.map((f) => f.source),
    answerId: execution.answerId,
    state: '已完成',
    due: 0,
    retrieved: true,
    conflict: answer.notice.length > 0,
  })
  m.seq++
}

// Only scoped, active restrictions enter the delivery path. No issue text is required.
export function syncPaperHold(m: Meta, i: import('../domain/issues').Issue) {
  if (i.drill || !i.highRisk) return
  const holds = (m.paperHolds ?? []).filter((x) => x.id !== i.id)
  if (i.contained && !i.outcome)
    holds.push({ id: i.id, library: i.original.library, app: i.original.app, work: i.affectedWork })
  m.paperHolds = holds
}
export function checkPaperHold(m: Meta, x: Ask, plan: PaperAnswer) {
  if (!x.agent || !plan.facts.length) return
  if (
    m.paperHolds?.some(
      (h) =>
        h.library === x.library &&
        (!h.app || h.app === x.agent?.id) &&
        (!h.work || !plan.scope?.work || plan.scope.work === h.work),
    )
  ) {
    throw Error('该研究的引用正在复核，暂不提供结论。请联系知识维护人员。')
  }
}
