import { auditClaim } from './paperAudit'
import {
  editionId,
  claimMeasure,
  facts,
  factLabel,
  kinds,
  standardLocation,
  type Trial,
  type ReportRow,
} from './paperBench'
import type { Edition } from './paperLinks'
import type { Claim, PaperAnswer, Shelf } from './paperQA'
import { presetId, sourcePath } from './paperSources'

export type Position = {
  version: string
  title: string
  revision: number
  page: number
  row?: number
  locator?: string
  evidence?: string
  path: string
}
export function describePosition(p?: Position) {
  if (!p) return '无法验证'
  return [
    kinds[p.version],
    p.version,
    p.title,
    '文件 v' + p.revision,
    '第 ' + p.page + ' 页',
    p.locator,
    p.evidence,
    p.row === undefined ? '公开链接仅定位至页' : '行起点 ' + p.row,
  ]
    .filter(Boolean)
    .join(' · ')
}
function place(e: Edition, page: number, path: string, index?: number): Position {
  const row = index === undefined ? undefined : e.anchors[index]
  const evidence = row
    ? e.results?.outcomes
        .flatMap((o) => {
          const estimates = o.estimates.filter(
            (v) => v.anchor.page === page && v.anchor.start === row.start,
          )
          if (!estimates.length) return []
          const endpoint = /pneumonia/i.test(o.endpoint)
            ? '肺炎发生率'
            : /crp/i.test(o.endpoint)
              ? 'CRP'
              : o.endpoint === '28-day mortality'
                ? '28 天死亡率'
                : o.endpoint
          return [endpoint + ' ' + estimates.map((v) => v.metric + ' ' + v.value).join('、')]
        })
        .join(' / ')
    : undefined
  return {
    evidence,
    version: editionId(e),
    title: e.name,
    revision: e.n,
    page,
    row: row?.start,
    locator: row?.locator || row?.section,
    path,
  }
}
// Resolve only addresses that the current, authorized revision could actually generate.
// A public PDF URL contains no row coordinate.
function resolvePath(s: Shelf, library: string, path?: string) {
  if (!path) return
  for (const e of s.editions) {
    const i = e.anchors.findIndex(
      (r) => sourcePath(library, e.id, e.n, r.page, r.start, e.extractionId) === path,
    )
    if (i !== -1) return place(e, e.anchors[i].page, path, library === presetId ? undefined : i)
  }
}
function expectedKey(c: Trial, f: Claim) {
  const allowed = [...c.required, ...('optional' in c ? c.optional : [])]
  const keys = allowed.filter((k) => facts[k].measure === claimMeasure(f))
  if (keys.length === 1) return keys[0]
  // For two values of the same measure use the number first, then the publication label for ties.
  const matches = keys.filter(
    (k) =>
      JSON.stringify(facts[k].value) === JSON.stringify(f.metric === 'P' ? f.value?.[0] : f.value),
  )
  const pool = matches.length ? matches : keys
  return pool.length === 1
    ? pool[0]
    : pool.find((k) => kinds[facts[k].version_id] === f.label.split(' · ')[0])
}
export type Reason =
  | '跨稿件错引'
  | '同稿错指标'
  | '错终点或表格行'
  | '漏报撤回'
  | '实际目标错'
  | '缺引'
  | '无法验证'
  | '数值或原文不符'
function check(s: Shelf, c: Trial, a: PaperAnswer, f: Claim, x: Claim['source'] | undefined) {
  const key = expectedKey(c, f)
  const ref = key ? standardLocation(s, a.library, key).reference : undefined
  const expected = resolvePath(s, a.library, ref)
  if (!x)
    return {
      id: f.id,
      key,
      expected,
      declared: undefined,
      actual: undefined,
      foreign: false,
      error: '缺引' as const,
    }
  const attached = s.editions.find((e) => e.id === x.item)
  const label = f.label.split(' · ')[0]
  const actual = resolvePath(s, a.library, x.path)
  const row = attached?.anchors[x.index]
  const path =
    attached && row
      ? sourcePath(a.library, attached.id, attached.n, row.page, row.start, attached.extractionId)
      : ''
  const declared = attached && row ? place(attached, row.page, path, x.index) : undefined
  const manuscript = key ? facts[key].version_id : undefined
  const missing = !x.path
  const foreign = !!(
    !missing &&
    ((manuscript &&
      (kinds[manuscript] !== label ||
        (declared?.version && declared.version !== manuscript) ||
        (actual?.version && actual.version !== manuscript))) ||
      (declared?.version && kinds[declared.version] !== label) ||
      (actual?.version && declared?.version && actual.version !== declared.version))
  )
  let error: Reason | undefined
  if (missing) error = '缺引'
  else if (
    !actual ||
    !declared ||
    !actual.version ||
    !declared.version ||
    !attached ||
    !row ||
    x.library !== a.library ||
    x.v !== attached.n ||
    a.revision !== s.revision ||
    x.paperRevision !== s.revision ||
    x.page !== row.page ||
    (x.fingerprint !== undefined && x.fingerprint !== attached.fingerprint) ||
    (x.anchorStart !== undefined && x.anchorStart !== row.start)
  )
    error = '无法验证'
  else if (x.path !== path) error = '实际目标错'
  else if (foreign) error = '跨稿件错引'
  else if (key && !expected) error = '无法验证'
  else {
    const atRow =
      attached.results?.outcomes.filter((o) =>
        o.estimates.some((v) => v.anchor.page === row.page && v.anchor.start === row.start),
      ) || []
    if (f.metric !== '撤回' && atRow.length && !atRow.some((o) => o.endpoint === f.endpoint))
      error = '错终点或表格行'
    else if (
      f.metric !== '撤回' &&
      f.metric !== 'count' &&
      atRow.length &&
      !atRow.some((o) =>
        o.estimates.some(
          (v) =>
            v.anchor.page === row.page && v.anchor.start === row.start && v.metric === f.metric,
        ),
      )
    )
      error = '同稿错指标'
    else if (f.metric !== 'count' && ref && ref !== path) error = '错终点或表格行'
    else if (auditClaim(s, a, { ...f, source: x }).error) error = '数值或原文不符'
  }
  return { id: f.id, key, expected, declared, actual, foreign, error }
}
export const citationsOf = (a: PaperAnswer) => new Map(a.facts.map((f) => [f.id, f.source]))
export function verify(s: Shelf, c: Trial, a: PaperAnswer, sources = citationsOf(a)) {
  const checks = a.facts.map((f) => check(s, c, a, f, sources.get(f.id)))
  const warning = a.facts.some(
    (f, i) => f.metric === '撤回' && !checks[i].error && /撤回/.test(f.text),
  )
  const history = a.facts.some(
    (f, i) => f.metric !== '撤回' && checks[i].declared?.version === 'B.pre.v1',
  )
  const missedWithdrawal =
    c.required.some((k) => k === 'withdraw') &&
    (!warning || (history && !a.notice.some((n) => /撤回/.test(n) && /历史|追溯/.test(n))))
  const errors = new Set<Reason>()
  for (const x of checks) if (x.error) errors.add(x.error)
  if (missedWithdrawal) errors.add('漏报撤回')
  return { revision: 'EV4.1', checks, missedWithdrawal, errors: [...errors] }
}
export type Verification = ReturnType<typeof verify>
export function verifyRow(s: Shelf, c: Trial, p: ReportRow) {
  if (!p.answer) return p
  const v = verify(s, c, p.answer)
  p.verification = v
  p.proofs?.forEach((proof, i) => {
    const check = v.checks[i]
    if (check.key) {
      proof.label = factLabel(check.key)
      proof.reference = standardLocation(s, p.answer!.library, check.key).reference
    }
  })
  if (v.errors.length) {
    p.pass = false
    p.wrongVersion ||= v.checks.some((x) => x.foreign)
    p.issues = [...new Set([...p.issues, ...v.errors])]
  }
  return p
}
