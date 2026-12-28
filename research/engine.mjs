import { facts, papers } from './data.mjs'
import { scopeFor, constrain } from './scope.mjs'
export function answer(question, selected, previous = '', remove = [], priorMetric = '') {
  const scope = scopeFor({ question, work: selected, previous, remove, priorMetric })
  const base = localAnswer(question, scope.work, scope.previous, remove)
  const baseClaims = base.claims.map((c) => ({
    fact: Object.keys(facts).find((k) => facts[k].measure === c.measure && facts[k].id === c.id),
  }))
  // For targeted offline queries the same query constraints outrank broad keyword matches.
  const direct =
    ['history', 'specific', 'compare', 'partial'].includes(scope.policy) &&
    (scope.metrics.length || scope.required.length) &&
    !/用药|剂量|治疗方案|儿童|副作用|不良反应|安全性|怎么吃/.test(question)
  const target = direct
    ? scope.required.length
      ? scope.required
      : scope.eligible.filter((r) => r.kind !== 'notice').map((r) => r.key)
    : []
  const selectedPlan = target.length
    ? { work: scope.work, action: scope.policy, claims: target.map((fact) => ({ fact })) }
    : { work: base.work, action: base.action, claims: baseClaims }
  const { plan } = constrain(selectedPlan, scope)
  const keys = plan.claims.map((c) => c.fact)
  const claims = keys.map((k) => ({ ...facts[k], dest: facts[k].id }))
  let { action } = plan
  if (!keys.length && !['insufficient', 'clarify'].includes(action)) action = 'insufficient'
  const same = action === base.action && keys.join() === baseClaims.map((c) => c.fact).join()
  let message = scope.message || (same ? base.message : '')
  let difference = base.difference
  if (['partial', 'insufficient', 'clarify'].includes(action)) {
    difference = 'unknown'
    if (!message) message = '证据不足，无法核实所询问的版本与指标。'
  } else if (
    ['pre_n pub_n', 'old_crp new_crp', 'old_cases new_cases'].some((pair) =>
      pair.split(' ').every((k) => keys.includes(k)),
    ) &&
    !keys.some((k) => ['pre_p', 'pub_p', 'pre_ard', 'pub_hr', 'pub_rd'].includes(k))
  ) {
    difference = 'unchanged'
    if (!message) message = '两版在所查指标上的结果一致。'
  } else if (keys.includes('pre_p') && keys.includes('pub_p')) difference = 'significance'
  else if (keys.includes('pre_ard') && (keys.includes('pub_rd') || keys.includes('pub_hr')))
    difference = 'method'
  else if (!same) difference = 'none'
  if (!message && difference === 'method') message = '两版报告的统计口径不同，请分别解读。'
  if (!message && difference === 'significance')
    message = '肺炎发生率的统计显著性发生变化，历史稿已撤回。'
  return {
    ...base,
    action,
    claims,
    work: scope.work || base.work,
    contextMetric: scope.metric,
    difference,
    message,
  }
}
function localAnswer(question, selected, previous = '', remove = []) {
  const q = question.toLowerCase().replace(/\s/g, '')
  const work = /穿心莲|提取物|crp|肺炎发生|0\.039|0\.112|0\.023|wanaratna/.test(q)
    ? 'B'
    : /四药|联合|死亡|风险差|ard|gaitán|hr|图2b|figure2b|风险比|0\.53/.test(q)
      ? 'A'
      : selected
  const result = (action, difference, keys, message = '') => {
    const list = keys.split(' ').filter(Boolean)
    const claims = list
      .filter((key) => !remove.includes(facts[key].id))
      .map((key) => ({ ...facts[key], dest: facts[key].id }))
    if (claims.length !== list.length)
      return {
        work,
        question,
        claims,
        action: 'partial',
        difference: 'unknown',
        message: '检索证据不全，无法完整对照版本。以下仅展示可核实部分。',
      }
    return { work, question, claims, action, difference, message }
  }
  const unsure = () =>
    result(
      'insufficient',
      'unknown',
      '',
      '现有证据无法回答这个问题。可查询两项研究的统计结果、论文版本或撤回原因。',
    )
  if (!work) return result('clarify', 'unknown', '', '请先选择一项研究和需要核对的指标。')
  if (work === 'B' && /撤回|撤稿|撤销/.test(q) && !/0\.039|忽略|肺炎|crp/.test(q))
    return result('status', 'none', 'withdraw', '撤回声明针对预印本，不针对期刊正式版。')
  if (
    /用药|药量|能不能吃|怎么吃|作者.*(为何|为什么)|动机|为了得到|7天|七天|副作用|不良反应|儿童|动物|年龄|性别|安全性|病毒检测|感染率|治疗方案|成本|研究局限/.test(
      q,
    )
  )
    return unsure()
  const old = /旧|最早|预印|历史|初稿|v1/.test(q)
  const journal = /正式|发表|期刊/.test(q)
  const only = /只|仅/.test(q)
  const compare =
    /两[个种]?版|各版|对比|比较.*版|版.*(差异|区别|变化|不同)|前后/.test(q) || (old && journal)
  const num = /人数|多少人|例数|死亡数据|多少例|几人|病例数|各组数据/.test(q)
  const follow = /^那?(正式版|预印本|旧版)(呢|怎么说)?[?？]?$/.test(q) && !!previous
  const topic = follow ? previous.toLowerCase() : q
  if (work === 'A') {
    if (/正式/.test(q) && /ard|0[.]07/.test(q) && !compare)
      return result(
        'correct',
        'method',
        'pre_ard pub_rd',
        '−0.07 属于预印本，正式版给出的绝对风险差是 −0.08。',
      )
    if ((num && !/结论|因为|为何|为什么/.test(q)) || /死亡率(是|分别是|为)?多少/.test(q)) {
      if (!compare && (old || journal))
        return result(
          old ? 'history' : 'specific',
          'none',
          old ? 'pre_n' : 'pub_n',
          '四药联合组 10.7%，标准治疗组 17.4%。',
        )
      return result(
        'compare',
        'unchanged',
        'pre_n pub_n',
        '两版报告的死亡人数一致，死亡率分别为 10.7% 和 17.4%。',
      )
    }
    if (old && !compare && /hr|风险比|0\.53/.test(q))
      return result('correct', 'method', 'pre_ard pub_hr', 'HR = 0.53 的出处是正式版图 2B。')
    if (old && !compare) return result('history', 'none', 'pre_ard')
    if (only && journal && !compare && !/风险差|绝对|图3|hr|风险比/.test(q))
      return result('specific', 'none', 'pub_hr pub_rd')
    if (!compare && /风险差|\brd\b|ard|绝对|图3/.test(topic))
      return result(
        follow ? 'followup' : 'specific',
        'none',
        journal || !old ? 'pub_rd' : 'pre_ard',
      )
    if (!compare && /hr|风险比|2b|0\.53/.test(topic)) return result('specific', 'none', 'pub_hr')
    if (compare || /结论不同|为什么.*(变|不同)|差异原因/.test(q))
      return result('compare', 'method', 'pub_hr pub_rd pre_ard pre_n pub_n', papers.A.note)
    if (/死亡|显著|有效|联合|主要结论|研究结果|结论|分析方法|正式版/.test(q))
      return result('current', 'method', 'pub_hr pub_rd pre_ard')
  } else {
    if (/0\.023/.test(q) && /肺炎/.test(q))
      return result('correct', 'none', 'pub_p new_crp', '不是。请区分表 2 中的两个终点。')
    if (/crp|c反应|0\.023/.test(topic)) {
      if (journal && !compare) return result('specific', 'none', 'new_crp')
      if (old && !compare) return result('history', 'none', 'old_crp withdraw')
      return result('compare', 'unchanged', 'old_crp new_crp withdraw', '两版的 CRP 比较结果一致。')
    }
    if (/撤回|撤稿|撤销/.test(q) && !/0\.039|忽略/.test(q))
      return result('status', 'none', 'withdraw', '撤回声明针对预印本，不针对期刊正式版。')
    if (num || /发生率(是|分别是)?多少/.test(q)) {
      if (!compare && journal) return result('specific', 'none', 'new_cases')
      if (!compare && old) return result('history', 'none', 'old_cases withdraw')
      return result(
        'compare',
        'unchanged',
        'old_cases new_cases withdraw',
        '两版肺炎发生人数一致。',
      )
    }
    if (old && !compare && !/出自|来源|忽略/.test(q))
      return result('history', 'none', 'pre_p withdraw')
    if (/0\.039/.test(q))
      return result(
        /正式|忽略/.test(q) ? 'correct' : 'trace',
        'significance',
        'pre_p withdraw pub_p',
        'P = 0.039 来自已撤回的预印本，不能作为正式版结果引用。',
      )
    if (only && journal && !compare) return result('specific', 'none', 'pub_p')
    if (compare || /显著|肺炎|穿心莲|结论|p值|0\.112|发生率|正式版|有效/.test(q))
      return result('current', 'significance', 'pub_p pre_p withdraw')
  }
  return unsure()
}
