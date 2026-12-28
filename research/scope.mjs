import { targets } from './targets.mjs'
import { facts, sources } from './data.mjs'

// Only corpus metadata belongs here. No evaluation questions or scores.
const rows = Object.entries(facts).map(([key, f]) => ({
  key,
  work: f.id[0],
  kind: f.version.split('.')[1],
  source: f.id,
  metric: f.measure === 'aRD' ? 'RD' : f.measure,
  withdrawn: !!sources[f.version].withdrawn,
  estimate: Array.isArray(f.value) ? f.value[0] : f.value,
}))
const pairedKinds = ['pre', 'journal']
const label = {
  HR: '风险比',
  RD: '风险差',
  pneumonia_p: '肺炎发生率 P 值',
  pneumonia_counts: '肺炎人数',
  death_28d_counts: '死亡人数',
  crp_day5_p: 'CRP 行',
}
export function scopeFor(input) {
  const request = targets(input)
  const {
    q,
    text,
    work,
    edition,
    metrics,
    previous,
    follow,
    status,
    specificTest,
    bound,
    compare,
    broad,
    only,
    correction,
  } = request
  const metric = metrics[0] || ''
  const study = rows.filter((r) => !work || r.work === work)
  const available = study.filter((r) => !input.remove?.includes(r.source))
  const notice = available.find((r) => r.kind === 'notice')
  const results = available.filter((r) => r.kind !== 'notice' && (!r.withdrawn || notice))
  const numbers = [...text.matchAll(/-?\d*\.\d+/g)].map((m) => Number(m[0]))
  const hits = study.filter((r) => numbers.includes(r.estimate))
  const trace = hits.length > 0 && /出自|来源|来自|追溯|哪个版本|哪一版|出处/.test(q)
  const mismatch =
    hits.length > 0 &&
    (correction ||
      (!compare &&
        ((edition && !hits.some((r) => r.kind === edition)) ||
          (metrics.length && !hits.some((r) => metrics.includes(r.metric))))))
  const motive = /动机|为了得到|为了让|故意|作者.*(为何|为什么|决定).*换/.test(q)
  const warnings = []
  let eligible = results,
    policy = '',
    message = '',
    required = [],
    gaps = []
  const relevant =
    metrics.length && !broad ? results.filter((r) => metrics.includes(r.metric)) : results
  const missing = pairedKinds.filter((k) => !relevant.some((r) => r.kind === k))
  const tasks = status ? ['核验文献状态'] : []
  const totalEffect =
    /显著|结论|有效|效果/.test(q) && !only && work === 'B' && metric === 'pneumonia_p'
  // Demand comes from the query, never from the gold set. Keep multiple
  // dimensions independent, including counts and tests in the same table.
  if (!work) {
    policy = 'clarify'
  } else if (specificTest && !metrics.length) {
    policy = 'insufficient'
    eligible = notice ? [notice] : []
    message = notice
      ? '现有撤回声明仅提及统计分析错误，没有写明具体检验名称，无法确认是哪种检验。'
      : '未取得可核验的声明，无法确认检验名称。'
  } else if (motive) {
    policy = 'insufficient'
    message = '现有证据能说明各版报告了哪些结果，无法据此判断作者更换方法的动机。'
  } else if (status && !metrics.length && !numbers.length && !compare && !follow) {
    policy = notice ? 'status' : 'insufficient'
    eligible = notice ? [notice] : []
  } else if (mismatch || trace) {
    // Look up both the quoted statistic and what the cited location reports.
    const family = new Set([...hits.map((r) => r.metric), ...metrics])
    const local = edition && hits.some((r) => r.kind === edition) && !trace
    const position = /(table|表)2/.test(q) && work === 'A' && edition === 'pre'
    if (position) family.add('RD')
    eligible = results.filter((r) => family.has(r.metric) && (!local || r.kind === edition))
    policy = mismatch ? 'correct' : 'trace'
    if (
      !hits.some((r) => eligible.includes(r)) ||
      (mismatch && edition && !eligible.some((r) => r.kind === edition)) ||
      [...family].some((m) => !eligible.some((r) => r.metric === m))
    ) {
      policy = 'insufficient'
      message = '当前证据不足以核实这个数值与指定版本或指标的对应关系。'
    } else if (mismatch) {
      message =
        edition && !hits.some((r) => r.kind === edition)
          ? '该数值不属于提问中指定的版本。以下分别列出原始出处和对应版本的结果。'
          : '请区分指标和原文位置，分别核对对应的数值。'
    } else if (missing.length) policy = 'partial'
    if (status && trace && notice)
      message = '撤回声明只能证明稿件状态。统计数值应引用对应版本的原表。'
  } else if (bound.length) {
    eligible = []
    for (const cell of bound) {
      const match = results.find((r) => r.metric === cell.metric && r.kind === cell.edition)
      if (match) eligible.push(match)
      else gaps.push(cell)
    }
    required = eligible.map((r) => r.key)
    policy = gaps.length ? 'partial' : 'specific'
  } else if (compare) {
    policy = missing.length ? 'partial' : 'compare'
    eligible = relevant
    if (!broad && metrics.length) required = relevant.map((r) => r.key)
    if (broad && work === 'A')
      required = relevant
        .filter((r) => ['RD', 'HR', ...metrics].includes(r.metric))
        .map((r) => r.key)
  } else if (follow && metrics.length) {
    policy = 'followup'
    eligible = relevant.filter((r) => r.kind === edition)
    if (metric === 'RD' && edition === 'journal')
      message = '沿用上轮的风险差口径。正式版报告的是 RD，需与调整后风险差 aRD 区分。'
  } else if (edition && (only || edition === 'pre' || (metrics.length && !totalEffect && !broad))) {
    eligible = relevant.filter((r) => r.kind === edition)
    policy = edition === 'pre' ? 'history' : 'specific'
    if (metrics.length > 1) required = eligible.map((r) => r.key)
  } else if (totalEffect) {
    policy = 'current'
  }
  // Second check against the original query, even when filtering returned
  // nonempty results. Restore only available rows from the requested edition.
  if (
    !bound.length &&
    (compare || edition) &&
    metrics.length &&
    !broad &&
    !['correct', 'trace', 'insufficient', 'current', 'clarify', 'status'].includes(policy)
  ) {
    for (const k of compare ? pairedKinds : [edition]) {
      for (const m of metrics) {
        const target = study.find((r) => r.kind === k && r.metric === m)
        if (!target) continue
        if (eligible.includes(target)) continue
        if (results.includes(target)) {
          eligible.push(target)
          required.push(target.key)
          warnings.push('恢复遗漏的' + label[m] + '证据')
        } else gaps.push({ edition: k, metric: m })
      }
    }
    if (gaps.length && eligible.length) policy = 'partial'
  }
  if (policy === 'specific' && metrics.length > 1)
    message = bound.length
      ? '两项结果来自不同版本和不同指标，不能据此判断同一指标是否发生变化。'
      : '这些指标来自同一版本，需要按各自的统计口径和原文位置分别解读。'
  if (policy === 'partial') {
    const details = gaps.length
      ? gaps
          .map((g) => (g.edition === 'pre' ? '预印本' : '正式版') + '的' + label[g.metric])
          .join('、')
      : missing.includes('pre')
        ? '预印本'
        : '正式版'
    message = '缺少可核验的' + details + '证据，无法完成全部对照。仅列出当前可核实的结果。'
  }
  if (!eligible.length && work && policy !== 'insufficient') {
    policy = 'insufficient'
    message = '所查询的版本或指标没有可用证据，无法可靠回答。'
  }
  if (
    policy !== 'status' &&
    policy !== 'insufficient' &&
    notice &&
    (eligible.some((r) => r.withdrawn) || status)
  )
    eligible = [...eligible, notice]
  if (status && work === 'B' && metrics.length && eligible.length && policy !== 'insufficient') {
    if (!notice) message += ' 未取得可核验的撤回声明，无法确认稿件状态。'
    else if (specificTest) message += ' 撤回声明未写明具体检验名称。'
  }
  if (missing.length || gaps.length) warnings.push('部分证据不可用')
  if (follow) warnings.push('沿用对话上下文')
  if (mismatch) warnings.push('核对数值归属')
  if (metrics.length > 1) warnings.push('并行核对多个指标')
  return {
    work,
    edition,
    metric,
    metrics,
    previous,
    policy,
    eligible,
    notice,
    missing,
    message,
    warnings,
    compare,
    tasks,
    required,
    gaps,
  }
}
export function constrain(plan, scope) {
  const { eligible, policy, notice } = scope
  const allowed = new Set(eligible.map((r) => r.key))
  const chosen = plan.claims.filter((c) => allowed.has(c.fact)).map((c) => c.fact)
  const additions = []
  const add = (k) => {
    if (!chosen.includes(k)) {
      chosen.push(k)
      additions.push(k)
    }
  }
  let action = plan.action
  if (['clarify', 'insufficient'].includes(policy)) {
    chosen.length = 0
    action = policy
  } else if (['trace', 'correct', 'followup', 'partial'].includes(policy)) {
    action = policy
    if (['trace', 'correct', 'followup'].includes(policy)) {
      for (const r of eligible) if (r.kind !== 'notice') add(r.key)
    }
    if (!chosen.length) action = 'insufficient'
  } else if (['history', 'specific'].includes(policy) && chosen.some((k) => k !== 'withdraw')) {
    action = policy
  }
  const hasResult = chosen.some((k) => k !== 'withdraw')
  if (hasResult && ['compare', 'partial', 'specific', 'history'].includes(policy)) {
    for (const k of scope.required) if (allowed.has(k)) add(k)
  }
  // Reclassify only a genuine two-edition query supported by both editions.
  // Off-scope, invented and mismatched references must still fail validation.
  if (
    policy === 'compare' &&
    pairedKinds.every((kind) => eligible.some((r) => chosen.includes(r.key) && r.kind === kind))
  ) {
    action = 'compare'
  }
  // An overall conclusion needs its withdrawn counterpart, but never broaden
  // an explicit single-version or single-value request.
  if (action === 'current' && (!policy || policy === 'current') && notice) {
    const selectedMetrics = new Set(
      eligible.filter((r) => r.kind === 'journal' && chosen.includes(r.key)).map((r) => r.metric),
    )
    for (const r of eligible) if (r.withdrawn && selectedMetrics.has(r.metric)) add(r.key)
  }
  if (chosen.some((k) => facts[k].version.endsWith('.pre.v1')) && notice) add(notice.key)
  if (hasResult && scope.tasks.length && notice && allowed.has(notice.key)) add(notice.key)
  if (policy === 'status' && chosen.includes('withdraw')) action = 'status'
  if (action === 'insufficient') chosen.length = 0
  const claims = chosen.map((fact) => ({ fact, source: facts[fact].id }))
  return { plan: { work: scope.work, action, claims }, additions }
}
