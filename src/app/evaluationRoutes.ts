import type { LocationQuery, RouteLocationNormalized, RouteLocationRaw } from 'vue-router'
import { presetAgentId, presetId } from '../domain/paperSources'
import type { Book } from '../application/evaluations'
import { readable, type Target } from '../domain/evaluations'

export const center = '/operation/evaluations'
export const issuesPath = center + '/issues'
export const reportPath = (id: string) => center + '/report/' + encodeURIComponent(id)
export const homeTasks = { path: center, query: { from: 'home', tab: 'tasks' } }

// Project only the task summaries returned by the permission-checked workspace.
export function recentEvaluations({ tasks, archives }: Pick<Book, 'tasks' | 'archives'>) {
  return [...tasks, ...archives]
    .sort((a, b) => b.started - a.started)
    .slice(0, 3)
    .map((item) => ({
      id: item.id,
      name: item.name,
      started: item.started,
      status: 'state' in item ? item.state + ' · 已执行 ' + item.done + '/' + item.total : '已归档',
      to: { path: center, query: { ...homeTasks.query, taskId: item.id } },
    }))
}
const origins = ['home', 'agent', 'editor', 'library', 'chat', 'debug', 'examples', 'assistant']
const fields = [
  'library',
  'app',
  'taskId',
  'from',
  'panel',
  'mode',
  'answer',
  'case',
  'search',
  'group',
  'edition',
  'result',
  'faultType',
  'progress',
  'part',
  'metric',
  'change',
  'anchor',
  'tab',
  'other',
  'id',
  'turn',
  'run',
  'row',
  'ref',
  'failure',
  'sdk',
  'preview',
]
export const invalidLocation = '评测链接无效，或原对象已不可用。请从有权限的入口重新进入。'
type Params = Record<string, string>
export function checkedQuery(query: LocationQuery): Params {
  const q: Params = {}
  for (const [k, v] of Object.entries(query)) {
    if (
      !fields.includes(k) ||
      typeof v !== 'string' ||
      (!v && k !== 'search') ||
      v.length > 512 ||
      /[\u0000-\u001f]/.test(v)
    )
      throw Error(invalidLocation)
    if (
      ['app', 'library', 'taskId', 'other', 'run', 'id', 'turn', 'answer'].includes(k) &&
      (/[\\/?#]/.test(v) || /^\.+$/.test(v))
    )
      throw Error(invalidLocation)
    q[k] = v
  }
  if (
    (q.from && !origins.includes(q.from)) ||
    (q.panel && q.panel !== 'research') ||
    (q.mode && q.mode !== 'debug') ||
    (q.sdk && q.sdk !== '1') ||
    (q.preview && q.preview !== '1') ||
    (q.sdk && q.preview) ||
    ((q.sdk || q.preview) && (!q.app || q.app === presetAgentId)) ||
    (q.mode && q.app) ||
    (q.from === 'chat' && !q.app) ||
    (q.from === 'editor' && !q.app) ||
    (['debug', 'library'].includes(q.from) && (!q.library || q.library === presetId)) ||
    (q.app === presetAgentId && q.library && q.library !== presetId) ||
    (q.library === presetId && q.app && q.app !== presetAgentId)
  )
    throw Error(invalidLocation)
  return q
}
export const reportFilterKeys = [
  'from',
  'mode',
  'sdk',
  'preview',
  'search',
  'group',
  'edition',
  'result',
  'faultType',
  'progress',
  'metric',
  'part',
  'anchor',
  'change',
  'other',
]
export function reportFilters(query: LocationQuery) {
  return Object.fromEntries(Object.entries(query).filter(([k]) => reportFilterKeys.includes(k)))
}
export function contextQuery(query: LocationQuery) {
  const { app, library, from, mode, sdk, preview } = query
  return { app, library, from, mode, sdk, preview }
}
export function destination(query: LocationQuery): RouteLocationRaw {
  const { from, library, app, answer, sdk, preview } = query
  const l = typeof library === 'string' ? library : ''
  const id = typeof app === 'string' ? app : ''
  const base = '/knowledge/' + encodeURIComponent(l)
  if (from === 'agent') return '/agent'
  if (from === 'examples') return '/knowledge/research'
  if (from === 'editor' && id)
    return { path: '/legacy-agent/edit', query: { mjAppid: id, appType: '对话' } }
  if (from === 'library' && l && l !== presetId) return base + '/papers'
  if (from === 'debug' && l && l !== presetId)
    return base + '/debug' + (query.panel === 'research' ? '?mode=papers' : '')
  if (from === 'assistant')
    return { path: '/knowledge/assistant', query: { library: l && l !== presetId ? l : undefined } }
  if (from === 'chat' && id)
    return {
      path: '/agent/' + encodeURIComponent(id) + '/chat',
      query: { library: l && l !== presetId ? l : undefined, answer, sdk, preview },
    }
  return '/home'
}
export function legacyEvaluation(
  to: Pick<RouteLocationNormalized, 'path' | 'query' | 'params'>,
): RouteLocationRaw | undefined {
  const { params, query } = to
  const path = to.path.toLowerCase().replace(/\/+$/, '')
  const oldLibrary = path.startsWith('/knowledge/') && path.endsWith('/evaluation')
  const assistant = path === '/knowledge/assistant'
  const chat = path.endsWith('/chat') || path.startsWith('/demo/apps/')
  if ((assistant || chat) && query.view !== 'evaluation' && !Array.isArray(query.view)) return
  if (
    path === center &&
    !(
      query.taskId &&
      (query.case ||
        query.other ||
        query.metric ||
        query.group ||
        (query.tab && query.tab !== 'tasks') ||
        query.search)
    )
  )
    return
  try {
    const raw = { ...query }
    if (assistant || chat) {
      if (raw.view !== 'evaluation') throw Error()
      delete raw.view
    }
    if (chat && raw.app === undefined) raw.app = String(params.appId)
    const q = checkedQuery(raw)
    const bind = (key: string, value: string) => {
      if (q[key] && q[key] !== value) throw Error()
      q[key] = value
    }
    if (oldLibrary) {
      bind('library', String(params.library))
      if (q.library === presetId) throw Error()
      q.from = 'library'
    } else if (assistant || chat) {
      if (chat) {
        bind('app', String(params.appId))
        if (params.channelId) {
          const channel = String(params.channelId)
          if (channel !== 'sdk' && channel !== 'preview') throw Error()
          bind(channel, '1')
        }
      }
      if (assistant && !q.library) bind('app', presetAgentId)
      if (q.app === presetAgentId) bind('library', presetId)
      if (!q.library) throw Error()
      q.from = q.app ? 'chat' : 'assistant'
    }
    if (oldLibrary || assistant || chat) {
      if (!q.taskId) q.panel = 'research'
      if (q.answer && !q.app) throw Error()
    }
    checkedQuery(q)
    if (path.endsWith('/issues')) return { path: issuesPath, query: q }
    if (
      params.run ||
      (q.taskId &&
        (q.case || q.other || q.metric || q.group || (q.tab && q.tab !== 'tasks') || q.search))
    ) {
      const id = String(params.run || q.taskId)
      if (q.taskId && q.taskId !== id) throw Error()
      delete q.taskId
      return { path: reportPath(id), query: q }
    }
    return { path: center, query: q }
  } catch {
    return { path: center, query: { invalid: '1' } }
  }
}
export function matchesScope(t: Target, q: LocationQuery) {
  return (
    (!q.app || q.app === t.app) &&
    (!q.library || q.library === t.library) &&
    (!q.mode || !t.app) &&
    (!q.panel || t.kind === '科研')
  )
}
export function scopeBook(book: Book, query: LocationQuery): Book {
  const q = checkedQuery(query)
  if (
    q.group ||
    q.edition ||
    q.result ||
    q.faultType ||
    q.progress ||
    q.panel ||
    q.answer ||
    q.case ||
    q.other ||
    q.id ||
    q.run ||
    q.turn ||
    q.ref ||
    q.row ||
    q.failure ||
    (q.tab && q.tab !== 'tasks') ||
    q.anchor ||
    q.change ||
    q.part ||
    q.metric
  )
    throw Error(invalidLocation)
  const targets = book.targets.filter((t) => matchesScope(t, q))
  if (!targets.length) throw Error(invalidLocation)
  const ids = new Set(targets.map((t) => t.library))
  const libraries = book.libraries
    .filter((l) => ids.has(l.id))
    .map((l) => {
      if (!q.app || l.id === presetId) return l
      const keys = new Set(
        targets
          .filter((t) => t.library === l.id)
          .flatMap((t) => JSON.parse(t.scope)[1] as string[]),
      )
      return { ...l, docs: l.docs.filter((d) => keys.has(d.key)) }
    })
  const datasets = book.datasets.filter((d) =>
    libraries.some((l) => l.id === d.library && readable(d, l.docs)),
  )
  const tasks = book.tasks.filter((task) => matchesScope(task.target, q))
  const archives = book.archives.filter((a) => matchesScope(a.target, q))
  if (q.taskId && ![...tasks, ...archives].some((t) => t.id === q.taskId))
    throw Error(invalidLocation)
  return {
    ...book,
    targets,
    libraries,
    datasets,
    tasks,
    archives,
    standards: (book.standards ?? []).filter(
      (x) =>
        (!q.app && !q.library) ||
        targets.some((t) => t.library === x.library && (!q.app || x.own?.app === q.app)),
    ),
    drafts: (book.drafts ?? []).filter((d) =>
      targets.some((t) => t.app === d.app && t.library === d.library && t.version === d.version),
    ),
  }
}
