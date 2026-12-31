import type { ActivityKind, Entry, Usage } from './consumption'
import { totals } from './consumption'
import type { Execution } from './paperExecution'
export type Activity = {
  day: string
  id: string
  kind: ActivityKind
  request?: Execution['request']
}
export function reconcile(
  rows: Entry[],
  activity: Activity[],
  duplicates: Usage['duplicates'],
  from: string,
  to: string,
) {
  const within = (v: { day: string }) => v.day >= from && v.day <= to
  const repeated = duplicates.filter(within)
  const conflicts = new Set(repeated.filter((v) => v.conflict).map((v) => v.id))
  const calls = new Map(rows.map((x) => [x.id, x]))
  const runs = new Map(activity.filter(within).map((x) => [x.id, x]))
  const issues: string[] = []
  const matched: Entry[] = []
  const by = new Map<string, Entry[]>()
  let excluded = 0,
    unknown = 0
  for (const a of runs.values()) {
    const q = a.request
    if (!q || q.upstream === '未调用') {
      if (!q && ['实时执行', '请求失败', '问答降级'].includes(a.kind)) {
        unknown++
        issues.push(a.id + ' · 执行缺少请求信息')
      } else excluded++
      continue
    }
    if (q.upstream === '未知') {
      unknown++
      issues.push(a.id + ' · 上游响应未知')
      continue
    }
    if (calls.get(q.id)?.executionId !== a.id) issues.push(a.id + ' · ' + q.id + ' · 缺少匹配回执')
  }
  for (const c of calls.values()) {
    const key = c.name + ' · ' + (c.purpose ?? '职责未采集')
    const list = by.get(key) ?? []
    list.push(c)
    by.set(key, list)
    const q = runs.get(c.executionId ?? '')?.request
    if (conflicts.has(c.id)) issues.push(c.id + ' · 同编号回执冲突，已去重，待核查')
    else if (!q || q.id !== c.id || q.upstream !== '已响应')
      issues.push(c.id + ' · 缺少可核对的执行')
    else if (
      q.tokens !== c.tokens ||
      q.ms !== c.ms ||
      q.purpose !== c.purpose ||
      (q.model ?? 'unknown') !== c.code
    )
      issues.push(c.id + ' · 用量、耗时、职责或模型不符')
    else matched.push(c)
  }
  return {
    matched,
    issues,
    excluded,
    unknown,
    repeated,
    groups: [...by].map(([label, items]) => ({ label, items, stats: totals(items) })),
  }
}
