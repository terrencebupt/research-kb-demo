import { access, agents, official, type Agent, type Turn } from '../domain/agents'
import { roles, stamp, type Meta, type Role } from '../domain/model'
import { resolveFeedback, type Resolution } from '../domain/feedback'
import { examples, exampleTurns } from '../domain/operationSamples'
import { viewTurn, canListPaperTurn, canInspectAgent as authorized } from './agentAnswers'
import { presetId } from '../domain/paperSources'
import { usable } from './agentSources'

export type OperationCommand = Resolution & {
  sample: string
  app: string
  turn: string
  answer: string
  feedback: string
}

function applications(m: Meta, r: Role, sample: string) {
  if (
    !m.sessions[r].active ||
    (r !== 'a' && r !== 'editor') ||
    (sample && !examples.includes(sample))
  )
    throw Error('当前范围不可访问')
  return agents(m).filter((a) => authorized(a, r) && (!sample || ['G', 'H'].includes(a.id)))
}
function handlers(m: Meta, a: Agent) {
  return (['a', 'editor'] as Role[]).filter((r) => authorized(a, r) && m.sessions[r].active)
}
const turns = (a: Agent, sample: string) => (sample ? exampleTurns(sample, a.id) : a.turns)
const valid = (t: Turn) => t.state === '已完成' && !!t.answerId
const key = (sample: string, fid: string) => sample + '/' + fid

export function processOperation(m: Meta, r: Role, c: OperationCommand, now = Date.now()) {
  const a = applications(m, r, c.sample).find((x) => x.id === c.app)
  const t =
    a &&
    turns(a, c.sample).find(
      (t) => valid(t) && official(t) && t.id === c.turn && t.answerId === c.answer,
    )
  if (
    !a ||
    !t?.feedback ||
    t.feedback.id !== c.feedback ||
    (t.paper && !viewTurn(m, r, t, a).paper)
  )
    throw Error('反馈已失效，请重新查询')
  const id = key(c.sample, c.feedback)
  const f = c.sample ? (m.operationSamples?.[id] ?? t.feedback) : t.feedback
  const result = resolveFeedback(
    f,
    r,
    c,
    r === 'a' || access(a, r) >= 3,
    handlers(m, a),
    c.sample ? Math.max(Date.parse(stamp), f.updated + 60000) : now,
  )
  if (c.sample) (m.operationSamples ??= {})[id] = f
  return result
}

export function operationView(m: Meta, r: Role, sample = '', now = Date.now()) {
  const apps = applications(m, r, sample)
  const seen = new Set<string>()
  const rows = apps.flatMap((a) => {
    const rounds = new Map<string, number>()
    return turns(a, sample).flatMap((t) => {
      if (!valid(t) || seen.has(t.answerId!) || !canListPaperTurn(m, r, a, t)) return []
      seen.add(t.answerId!)
      const group = JSON.stringify([t.user, t.thread, t.channel])
      const round = (rounds.get(group) ?? 0) + 1
      rounds.set(group, round)
      const y = sample && t.sources[0]?.item === 'Y'
      const safe = y && sample !== '来源失效' && usable(m, r, 'B') ? t : viewTurn(m, r, t, a)
      const paper = safe.paper
      // A parent is an independent historical record. Never broaden permissions via its child.
      const parent =
        paper?.execution?.parent &&
        a.turns.find(
          (v) =>
            v.id === paper.execution?.parent &&
            v.thread === t.thread &&
            v.channel === t.channel &&
            v.user === t.user &&
            v.paper?.library === paper.library &&
            valid(v) &&
            canListPaperTurn(m, r, a, v),
        )
      const previous = parent ? viewTurn(m, r, parent, a) : undefined
      const hidden = t.sources.length > 0 && !safe.sources.length
      const config = t.debug ?? a.versions[t.version - 1]?.config
      const f = official(t) ? safe.feedback : undefined
      const feedback = sample && f ? (m.operationSamples?.[key(sample, f.id)] ?? f) : f
      const code = String(Object.keys(roles).indexOf(t.user) + 1).padStart(3, '0')
      return [
        {
          sourceKind: sample
            ? '独立样例'
            : t.paper &&
                (t.paper.library === presetId || t.paper.library === m.paperInstall?.library)
              ? '演示记录'
              : '业务记录',
          app: a.id,
          appName: t.appName,
          version: t.version,
          thread: t.thread,
          round,
          turn: t.id,
          answerId: t.answerId!,
          execution: sample ? undefined : (safe.paper?.execution ?? safe.localExecution),
          question: safe.question,
          research: paper
            ? {
                library: paper.library,
                revision: paper.revision,
                paragraphs: paper.delivery?.paragraphs,
                executionId: paper.execution?.id,
                recorded: !!paper.record,
                pending: [] as string[],

                replay: paper.delivery?.method === '历史回放',
                mode:
                  paper.model === '本地降级'
                    ? '本地降级'
                    : paper.execution?.request?.upstream === '已响应'
                      ? '实时模型'
                      : '本地核验',
                previous: previous?.paper
                  ? { question: previous.question, turn: previous.id, answerId: previous.answerId! }
                  : undefined,
                parent: !!paper.execution?.parent,
                inherited: paper.basis?.inherited,
                range: paper.basis?.range,
                decision: paper.decision && {
                  status: paper.decision.status,
                  category: paper.decision.category,
                  issueId: paper.decision.issueId,
                },
              }
            : undefined,
          time: t.time,
          channel: t.channel,
          formal: official(t),
          feedback,
          user: t.user,
          name:
            sample && ['qa', 'guest'].includes(t.user)
              ? '同名用户'
              : m.displayNames?.[t.user] || roles[t.user],
          code: r === 'a' ? 'DEMO-' + code : 'DEMO-***',
          number: r === 'a' ? 'U' + code : 'U***',
          org: t.user === 'b' ? '机构乙' : '机构甲',
          topic: paper
            ? '科研论文'
            : (['归档', '住宿', '出差申请', '会议室', '报销'].find((k) =>
                safe.question.includes(k),
              ) ?? ''),
          answer: safe.answer,
          sources: safe.sources.map(
            ({ title, scope, v, page, index, quote, path, anchorStart }, i) => {
              const fact =
                paper?.facts[i]?.source.path === path && paper?.facts[i]?.source.index === index
                  ? paper.facts[i]
                  : paper?.facts.find((c) => c.source.path === path && c.source.index === index)
              return {
                title,
                scope,
                v,
                page,
                index,
                quote,
                path,
                ...(fact ? { claim: fact.id, label: fact.label, anchorStart } : {}),
              }
            },
          ),
          retrieval: hidden
            ? '来源不可访问'
            : safe.sources.length
              ? '已命中'
              : !sample && !(t.retrieved ?? config?.rag)
                ? '未检索'
                : '未命中',
          manage: r === 'a' || access(a, r) >= 3,
          debug: !sample && !a.preset && access(a, r) >= 2,
          targets: handlers(m, a).filter((x) => x !== r && x !== feedback?.handler),
          message: sample
            ? t.answerId === 'Q1' && r === 'a'
              ? 'M1'
              : ''
            : safe.paper?.execution?.request?.upstream === '已响应' && access(a, r) >= 2
              ? t.answerId!
              : '',
        },
      ]
    })
  })
  return {
    now: sample ? Date.parse(stamp) : now,
    access: m.knowledge.accessRevision,
    apps: apps.map((a) => ({
      id: a.id,
      version: a.versions.length,
      revision: a.revision,
      name: sample
        ? a.id === 'G'
          ? '差旅助手'
          : '办公助手'
        : (a.versions.at(-1)?.config.name ?? a.draft.name),
    })),
    rows,
  }
}
export type OperationView = ReturnType<typeof operationView>
export type Row = OperationView['rows'][number]
