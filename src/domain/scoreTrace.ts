import type { Case, Checks, Dimension, Output } from './evaluations'
import { refKey } from './evaluations'
import type { Source } from './agents'
import { factLabel, facts, standardEvidence, claimMeasure } from './paperBench'
import { describePosition, type Verification } from './paperVerification'
import { paperWorks, type Claim, type PaperAnswer, type Shelf } from './paperQA'
import { consistentNumbers } from './paperDelivery'
import { journal, phase, tick, describeSource } from './generationTrace'
import { safeText, type Retrieval, type Snapshot, type Evidence } from './retrievalTrace'
import { presetId } from './paperSources'

export type Binding = {
  claim: string
  statement: string
  ids: string[]
  expected: string
  declared: string
  actual: string
  error?: string
  key?: string
  paragraphs?: string[]
  target?: string
  attached?: string
  metric?: string
  support?: boolean
  link?: boolean
}
const axes = ['原始主证命中', '筛选保留', '上下文送达', '观点支持', '链接命中'] as const
type Verdict = '通过' | '未通过' | '未判' | '待评审'
export type Assertion = {
  name: string
  condition: string
  expected: string
  actual: string
  verdict: Verdict
  ids: string[]
  denominator: number
  standard: string
}
export type Dependency = {
  name: string
  key: string
  ids: string[]
  manuscript?: string
  study?: string
  topic?: string
  metric?: string
  primary?: boolean
  value?: number
}
export type ScoreDetail = {
  dependencies?: Dependency[]
  version: '链路指标 v1.1'
  standard: string
  result: Verdict
  confidence: '可核验' | '证据有限' | '不可判定'
  assertions: Assertion[]
  metrics: { name: string; hit: number; total: number; unknown: number }[]
  supplement?: { claim: string; revision: string; correct: number; cited: number }
}
type Basis = Pick<Snapshot, 'nodes' | 'evidence' | 'truncated' | 'generation'>
type Group = {
  target?: Omit<Dependency, 'name' | 'key' | 'ids'>
  name: string
  key?: string
  match?: (e: Evidence) => boolean
  sources?: Source[]
}
const verdict = (pass?: boolean): Verdict =>
  pass === undefined ? '未判' : pass ? '通过' : '未通过'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function locate(s: Source, e: Evidence) {
  return (
    s.library === e.library &&
    s.item === e.item &&
    s.v === e.v &&
    s.page === e.page &&
    s.fingerprint === e.fingerprint &&
    s.anchorStart === e.anchorStart &&
    s.index === e.index
  )
}
function groups(c: Case, shelf?: Shelf): Group[] {
  const studies = c.trial && shelf ? paperWorks(shelf) : []
  if (c.trial)
    return c.trial.required.map((key) => {
      const dest = shelf && standardEvidence(shelf, key)
      const measure = facts[key].measure
      const metric = measure.endsWith('_p')
        ? 'P'
        : measure === 'status'
          ? '撤回'
          : measure.endsWith('counts')
            ? 'count'
            : measure
      return {
        key,
        name: factLabel(key),
        target:
          dest && shelf && standardEvidence(shelf, key, true)
            ? {
                manuscript: dest.e.id + '@' + dest.e.n,
                study: studies.find((w) => w.editions.some((e) => e.id === dest.e.id))?.id,
                primary: dest.e.fields.kind === '正式版',
                metric,
                topic:
                  measure === 'status'
                    ? undefined
                    : measure.startsWith('pneumonia')
                      ? 'pneumonia'
                      : measure.startsWith('crp')
                        ? 'crp'
                        : 'mortality',
                value: typeof facts[key].value === 'number' ? facts[key].value : undefined,
              }
            : undefined,
        match: dest
          ? (e: Evidence) =>
              e.item === dest.e.id &&
              e.v === dest.e.n &&
              e.fingerprint === dest.e.fingerprint &&
              e.extraction === dest.e.extractionId &&
              e.page === dest.row.page &&
              e.anchorStart === dest.row.start &&
              e.metric === metric
          : undefined,
      }
    })
  const r = c.review
  if (r)
    return r.anchors.map((s, i) => {
      const sources = [
        s,
        ...(r.gold?.equivalents ?? []).filter((x) => x.primary === i).map((x) => x.source),
      ]
      return {
        name: sources.map((v) => describeSource(v)).join(' 或 '),
        sources,
        match: (e) => sources.some((v) => locate(v, e)),
      }
    })
  return c.evidence ? [{ name: c.evidence, match: (e) => refKey(e) === c.evidence }] : []
}
function supports(f: Claim, key: string, a: PaperAnswer) {
  const x = facts[key]
  const value =
    f.metric === 'P'
      ? f.value?.[0]
      : f.metric === 'count'
        ? f.value?.map((v) => String(v).split('/').map(Number))
        : f.value
  const right = f.metric === '撤回' ? /撤回/.test(f.text) : same(x.value, value)
  return (
    claimMeasure(f) === x.measure &&
    right &&
    (!a.delivery ||
      (consistentNumbers(a.delivery, f.id) &&
        a.delivery.references.some(
          (r) =>
            r.id === f.id &&
            r.metric === f.metric &&
            r.endpoint === f.endpoint &&
            same(r.value, f.value),
        ) &&
        a.delivery.paragraphs.some((p) => p.citations.some((c) => c.id === f.id))))
  )
}
export function bindClaims(
  a: PaperAnswer,
  v: Verification,
  basis: Basis | undefined,
  actual: Source[],
): Binding[] {
  return a.facts.map((f, i) => {
    const check = v.checks.find((x) => x.id === f.id)
    const key = check?.key
    const refs = a.delivery?.references.find((x) => x.id === f.id)
    const source = actual[i]
    const match =
      !!source &&
      source.item === f.source.item &&
      source.v === f.source.v &&
      source.library === f.source.library &&
      source.path === f.source.path &&
      source.index === f.source.index &&
      source.fingerprint === f.source.fingerprint &&
      source.page === f.source.page &&
      source.anchorStart === f.source.anchorStart
    const declaration = refs
      ? [
          refs.version,
          '文件 v' + refs.revision,
          '第 ' + refs.page + ' 页',
          refs.start !== undefined ? '行起点 ' + refs.start : '',
          refs.metric,
          refs.fingerprint,
        ]
          .filter(Boolean)
          .join(' · ')
      : describeSource(f.source, f.metric)
    const aligned =
      !refs ||
      (!!source &&
        refs.item === source.item &&
        refs.revision === source.v &&
        refs.page === source.page &&
        refs.start === source.anchorStart &&
        refs.fingerprint === source.fingerprint &&
        refs.metric === f.metric)
    const err = !source
      ? '缺引'
      : (check?.error ?? (!match ? '实际引用与声明不符' : !aligned ? '声明与原件不符' : undefined))
    const ids = basis?.nodes[7]?.output.filter((x) => x.claim === f.id).map((x) => x.id) ?? []
    return {
      claim: f.id,
      ids,
      key,
      statement: safeText(f.text),
      metric: f.metric,
      paragraphs: a.delivery?.paragraphs
        .filter((p) => p.citations.some((x) => x.id === f.id))
        .map((p) => p.id + ' · ' + p.purpose),
      expected: key ? factLabel(key) + ' · ' + describePosition(check?.expected) : '冻结标注未收录',
      declared: declaration,
      attached: source ? describeSource(source, check?.declared?.evidence) : undefined,
      actual: !source
        ? '无引用'
        : !match && !check?.error
          ? '变更后的落点未核验'
          : describePosition(check?.actual),
      target: source && match && check?.actual ? check.actual.path : undefined,
      error: err,
      support: key ? supports(f, key, a) : undefined,
      link: err ? false : !check?.actual || !key ? undefined : true,
    }
  })
}
export function assertions(
  c: Case,
  out: Output,
  rules: Dimension[],
  checks: Checks,
  standard: string,
  basis: Basis | undefined,
  bindings: Binding[],
  shelf?: Shelf,
): ScoreDetail {
  const list: Assertion[] = []
  const add = (
    name: string,
    condition: string,
    expected: string,
    actual: string,
    state: Verdict,
    ids: string[],
    policy = standard,
  ) => {
    list.push({
      name,
      condition,
      expected,
      actual,
      verdict: state,
      ids,
      denominator: Number(state === '通过' || state === '未通过'),
      standard: policy,
    })
  }
  const g = out.paper
  const version = '链路指标 v1.1'
  const scope = groups(c, shelf)
  for (const group of scope) {
    const observed = [3, 6, 7].map((n, i) => {
      const node = basis?.nodes[n]
      if (!group.match && basis && !basis.truncated && basis.generation?.grade) {
        const prior = basis.generation.grade.assertions.find(
          (x) => x.name === axes[i] && x.expected === group.name,
        )
        if (prior?.denominator && node?.state === '完成') return prior.ids
      }
      if (
        !node ||
        node.state !== '完成' ||
        basis?.truncated ||
        !group.match ||
        (n === 3 && group.key && facts[group.key].measure.endsWith('counts'))
      )
        return undefined
      return node.output
        .filter((x) => {
          const item = basis?.evidence[x.id]
          return item && group.match!(item)
        })
        .map((x) => x.id)
    })
    for (const [i, ids] of observed.entries()) {
      const n = [4, 7, 8][i]
      add(
        axes[i],
        'N0' + n + ' 有完整快照与可定位的预期证据',
        group.name,
        ids === undefined
          ? '快照或预期锚点不足'
          : ids.length
            ? '匹配 ' + ids.length + ' 条'
            : '未命中',
        verdict(ids === undefined ? undefined : !!ids.length),
        ids ?? [],
        version,
      )
    }
    const claims = bindings.filter((b) =>
      group.key
        ? b.key === group.key
        : b.ids.some((id) => basis?.evidence[id] && group.match?.(basis.evidence[id])),
    )
    const ids = claims.flatMap((b) => b.ids)
    const support =
      group.key && g?.answer && g.verification ? claims.some((b) => b.support) : undefined
    const links =
      basis?.nodes[7]?.state === '跳过' && !g
        ? undefined
        : group.key
          ? g?.verification
            ? claims.some((b) => b.link)
            : undefined
          : group.sources
            ? group.sources.some((v) =>
                out.sources.some((s) => locate(s, v) && v.path === s.path && v.quote === s.quote),
              )
            : out.sources.some((s) => refKey(s) === group.name && s.path && s.quote)
    const actual = claims.map((x) => x.claim).join('、') || '无匹配观点'
    add(
      axes[3],
      '按交付观点的指标、数值与正文核对',
      group.name,
      support === undefined ? '无独立观点断言' : actual,
      verdict(support),
      ids,
      version,
    )
    add(
      axes[4],
      '按声明和实际地址核对，公开链接仅验证到页',
      group.name,
      group.key ? actual : out.sources.map(refKey).join('、') || '无引用',
      verdict(links),
      ids,
      version,
    )
  }
  for (const rule of rules) {
    const keyword = rule === '回答',
      manual = rule === '人工评审'
    const expected = manual
      ? '等待独立意见'
      : g
        ? keyword
          ? '覆盖必答观点且无错稿或越界'
          : rule === '检索'
            ? '沿用冻结观点缺失列表'
            : '所有引用及链接正确'
        : keyword
          ? '必答 ' +
            safeText(c.expected) +
            (c.review?.forbid ? ' · 禁答 ' + safeText(c.review.forbid) : '')
          : scope.map((x) => x.name).join('、') || '不引用'
    const actual = manual
      ? '尚未评审'
      : g
        ? rule === '检索'
          ? g.missing.join('、') || '无缺失'
          : keyword
            ? g.covered + '/' + g.required + ' · ' + (g.issues.join('、') || '未发现问题')
            : g.correct + '/' + g.cited + ' · 实际链接 ' + out.sources.length + '/' + g.links
        : keyword
          ? safeText(out.text)
          : rule === '检索'
            ? out.retrieved.join('、') || '无'
            : out.sources.map(refKey).join('、') || '无'
    add(
      rule,
      '本任务已启用',
      expected,
      actual,
      manual ? '待评审' : verdict(checks[rule]),
      bindings.flatMap((x) => x.ids),
    )
  }
  if (g)
    for (const proof of g.proofs ?? []) {
      if (!proof.counted) continue
      const bound = bindings.find((b) => b.claim === proof.id)
      add(
        '观点 ' + proof.id,
        '冻结规则计入引用分母',
        proof.label,
        bound?.statement ?? '原观点未采集',
        verdict(proof.correct),
        bound?.ids ?? [],
      )
    }
  const metrics = axes.map((name) => {
    const rows = list.filter((x) => x.name === name)
    return {
      name,
      hit: rows.filter((x) => x.verdict === '通过').length,
      total: rows.filter((x) => x.denominator).length,
      unknown: rows.filter((x) => !x.denominator).length,
    }
  })
  return {
    version,
    standard,
    assertions: list,
    dependencies: scope.flatMap((group) =>
      group.key
        ? [
            {
              key: group.key,
              name: group.name,
              ...group.target,
              ids: Object.entries(basis?.evidence ?? {})
                .filter(([, e]) => group.match?.(e))
                .map(([id]) => id),
            },
          ]
        : [],
    ),
    metrics,
    confidence:
      !basis || basis.truncated || !scope.length
        ? '不可判定'
        : metrics.some((x) => x.unknown) || g?.review
          ? '证据有限'
          : '可核验',
    result: rules.includes('人工评审') ? '待评审' : verdict(Object.values(checks).every(Boolean)),
    supplement: g?.review && out.sources.length === g.links ? { ...g.review } : undefined,
  }
}
export function recordGrade(
  log: Retrieval,
  c: Case,
  out: Output,
  rules: Dimension[],
  checks: Checks,
  standard: string,
  start: ReturnType<typeof tick>,
  previous?: Basis,
) {
  const basis = log.path === '回放' ? previous : log
  const generation = journal(log)
  const g = out.paper
  const at = tick()
  if (g?.answer && g.verification) {
    generation.bindings = bindClaims(g.answer, g.verification, basis, out.sources)
    phase(log, 12, at, {
      核验版本: g.verification.revision,
      公开链接: g.answer.library === presetId ? '只能验证到页' : '文件修订、页、行和指标',
      异常: generation.bindings.filter((x) => x.error).map((x) => x.claim + ' ' + x.error),
      撤回提示缺失: g.verification.missedWithdrawal,
    })
  } else if (log.path === '回放') {
    generation.bindings =
      previous?.generation?.bindings?.map((b, i) =>
        out.sources[i]
          ? structuredClone(b)
          : { ...b, error: '缺引', actual: '无引用', link: false, target: undefined },
      ) ?? []
    phase(log, 12, at, { 引用数: out.sources.length, 核验: '按原交付记录和副本来源核对' })
  }
  const grade = assertions(
    c,
    out,
    rules,
    checks,
    standard,
    basis,
    generation.bindings ?? [],
    log.expectedShelf ?? log.shelf,
  )
  generation.grade = grade
  phase(log, 13, start, {
    冻结标准: standard,
    样本原判: grade.result,
    诊断依据: grade.confidence,
    评分规则: rules,
  })
}
export function gradeError(log: Retrieval, start: ReturnType<typeof tick>, standard: string) {
  phase(
    log,
    13,
    start,
    { 冻结标准: standard, 样本原判: '待评审', 诊断依据: '不可判定' },
    '失败',
    'SCORING_ERROR',
  )
}
