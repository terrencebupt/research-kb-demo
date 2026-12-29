import { askPreset, openPreset, presetId } from './researchPreset'
import { isPages } from '../infra/paths'
import { beijing } from '../domain/documents'
import { access, agents, bound, type Turn } from '../domain/agents'
import { libraryLevel } from '../domain/knowledge'
import type { Meta, Role } from '../domain/model'
import { planPaper, textOf, type Question, type PaperAnswer } from '../domain/paperQA'
import { sensitiveHit } from '../domain/system'
import type { ReadTable, WriteTable } from '../infra/database'
import { usable } from './agentSources'
import { applyAgent } from './agents'
import { paperShelf } from './paperLinks'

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
  checkTransfer(m, x, answer)
  return answer
}
export function checkTransfer(m: Meta, x: Ask, answer: PaperAnswer) {
  const hit = sensitiveHit(m, x.question)
  if (hit?.input || (hit?.web && x.remote)) throw Error('该问题受限')
  if (
    x.remote &&
    answer.facts.some((f) => sensitiveHit(m, [f.text, f.label, f.source.quote].join(' ')))
  )
    throw Error('原文含受限词，请使用本地模式')
}
export function modelInput(question: string, a: PaperAnswer) {
  return {
    question,
    evidence: a.facts.map(({ id, label, text, source }) => ({
      id,
      version: label,
      fact: text,
      quote: source.quote,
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
export async function consult(a: PaperAnswer, x: Ask, signal?: AbortSignal, transport = fetch) {
  if (!x.remote) return structuredClone(a)
  if (isPages) throw Error('在线体验仅支持浏览器本地核验')
  if (!a.facts.length) return { ...a, model: '证据不足 · 未调用模型' }
  let res: Response
  try {
    res = await transport('/api/paper-model', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'X-Paper-Client': '1' },
      body: JSON.stringify(modelInput(x.question, a)),
    })
  } catch (e) {
    signal?.throwIfAborted()
    throw Error(
      (e as Error).name === 'TimeoutError'
        ? '模型核验超时，请重试'
        : '无法连接模型服务，请检查网络或切换到本地核验',
    )
  }
  if (!res.ok) {
    const message: Record<number, string> = {
      429: '模型服务繁忙，请稍后重试',
      503: '服务端未配置模型，请选择本地模式',
      504: '模型核验超时，请重试',
    }
    throw Error(message[res.status] || '模型调用或证据校验失败，可重试或选择本地模式')
  }
  const { order, model, tokens, focus: key } = await res.json()
  if (
    !model ||
    !Array.isArray(order) ||
    !order.length ||
    order.some((id) => !a.facts.some((f) => f.id === id)) ||
    new Set(order).size !== order.length
  )
    throw Error('模型返回的出处无效，已拦截')
  const answer = structuredClone(a)
  answer.selected = order
  answer.model = model
  answer.tokens = Number(tokens) || 0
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
  return answer
}
export function saveQuestion(m: Meta, r: Role, x: Ask, answer: PaperAnswer) {
  if (!x.agent) {
    if (answer.selected.length) {
      const id = crypto.randomUUID()
      ;(m.paperDebugCalls ??= []).push({
        id,
        app: null,
        message: id,
        code: answer.model,
        name: answer.model,
        type: 'LLM',
        at: beijing(),
        status: '成功',
        tokens: answer.tokens || undefined,
        ms: answer.elapsed,
      })
      m.seq++
    }
    return
  }
  const { id, thread, channel } = x.agent
  for (const f of answer.facts) f.source.paperApp = id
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
    answerId: crypto.randomUUID(),
    state: '已完成',
    due: 0,
    retrieved: true,
    conflict: answer.notice.length > 0,
  })
  m.seq++
}
