import { startRules, rawRules } from './generationTrace'
import { PaperRetrieval } from './paperRetrieval'
import { composeDelivery, bodyOf, type Delivery } from './paperDelivery'
import { groupStudies, timeline, type Edition } from './paperLinks'
import { describe, significant, type Outcome, type Estimate } from './paperClaims'
import type { Anchor } from './paper'
import type { Source } from './agents'
import type { paperShelf } from '../application/paperLinks'

export type Shelf = Awaited<ReturnType<typeof paperShelf>>
export type PaperContext = {
  work: string
  endpoint: string
  metric: string
  edition?: { item: string; v: number; extraction: string }
}
export type Question = {
  question: string
  library: string
  work?: string
  previous?: PaperContext
  remote: boolean
  generate?: boolean
}
export type Claim = {
  endpoint?: string
  value?: number[] | string[]
  significant?: boolean
  id: string
  label: string
  text: string
  metric: string
  source: Source
}
export type PaperAnswer = {
  delivery?: Delivery
  record?: import('./paperTurnRecord').AnswerRecord
  decision?: {
    issueId: string
    status: string
    category: string
    guards: { item: string; v: number }[]
  }
  execution?: import('./paperExecution').Execution
  basis?: {
    range: string
    inherited: boolean
    endpointSwitch?: boolean
    locate?: boolean
    correction?: boolean
    numeric?: boolean
    partial?: boolean
    ignored?: boolean
    governanceNotice?: string
  }
  library: string
  revision: number
  scope?: PaperContext
  title: string
  notice: string[]
  facts: Claim[]
  summary: string
  trace: string[]
  model: string
  tokens: number
  elapsed: number
  selected: string[]
}
type Topic = 'mortality' | 'pneumonia' | 'crp' | ''
const subject = (s: string): Topic =>
  /crp|反应蛋白/i.test(s)
    ? 'crp'
    : /肺炎|pneumonia/i.test(s)
      ? 'pneumonia'
      : /死亡|mortality|death|四药|四联|生存/i.test(s)
        ? 'mortality'
        : ''
const typeOf = (s: string) =>
  /风险差|绝对风险|调整后差值|图\s*3|\ba?rd\b/i.test(s)
    ? 'RD'
    : /\bhr\b|风险率比|危险比|hazard ratio|图\s*2b/i.test(s)
      ? 'HR'
      : /\ba?rr\b|相对风险/i.test(s)
        ? 'RR'
        : /人数|多少人|例数|事件数|死亡数|计数|分子|分母|病例数|counts|arm sizes/.test(s)
          ? 'count'
          : /p\s*值|p[- ]?value/i.test(s)
            ? 'P'
            : ''
const clean = (s: string) => s.replace(/[−–]/g, '-').toLowerCase()
const historical = (e: Edition) => e.fields.kind === '预印本'
const withdrawn = (e: Edition) => !!e.results?.withdrawal || e.fields.kind === '撤回声明'
const journal = (e: Edition) => e.fields.kind === '正式版'
const rows = (e: Edition) => e.results?.outcomes || []
const publication = (e: Edition) =>
  [e.fields.kind, e.date || e.fields.year, e.fields.venue].filter(Boolean).join(' · ')
const outcomeName = (s: string) =>
  s.replace(/^(\d+)-day mortality$/i, '$1 天死亡率').replace(/^pneumonia$/i, '肺炎发生率')
export function paperWorks(s: Shelf) {
  return groupStudies(s.editions, s.history).works.map((w) => {
    const primary = w.editions.find(journal) ?? w.editions.at(-1)!
    return { ...w, title: primary.fields.title || primary.name }
  })
}
type Work = ReturnType<typeof paperWorks>[number]
export function studyLabel(work: Work, works: Work[]) {
  if (!works.some((v) => v.id !== work.id && v.title === work.title)) return work.title
  const e = work.editions.find(journal) ?? work.editions[0]
  return [e.registration || e.fields.doi || e.name, work.title].join(' · ')
}
export function paperPrompts(s: Shelf, work?: string) {
  const list = paperWorks(s)
    .filter((w) => !work || w.id === work)
    .flatMap((w) => w.editions)
  const out: string[] = []
  const pneumonia = list.filter((e) => rows(e).some((o) => subject(o.endpoint) === 'pneumonia'))
  if (pneumonia.some((e) => /andrographis paniculata/i.test(e.fields.title)))
    out.push('穿心莲提取物能显著降低肺炎发生率吗？')
  if (pneumonia.length) out.push('肺炎发生率的 P 值有何变化？')
  if (
    list.some((e) =>
      rows(e).some(
        (o) =>
          o.endpoint === '28-day mortality' && o.arm.includes('+') && o.arm.split('+').length >= 3,
      ),
    )
  )
    out.push(
      '四药联合治疗能显著降低 28 天死亡率吗？',
      '正式版的绝对风险差显著吗？',
      '预印本和正式版的死亡人数变了吗？',
    )
  if (list.some(withdrawn)) out.push('为什么撤回预印本？')
  if (list.some((e) => rows(e).some((o) => subject(o.endpoint) === 'crp')))
    out.push('两版 CRP 的结果变了吗？')
  return out
}

export function planPaper(
  s: Shelf,
  name: string,
  input: Question,
  record?: import('./paperExecution').RecordStep,
): PaperAnswer {
  const q = clean(input.question.trim()).replace(
    /(?:不要|不讨论|不需要|不比较|not the )[^，。；,;？?]*/g,
    '',
  )
  const result: PaperAnswer = {
    library: input.library,
    revision: s.revision,
    title: '',
    summary: '',
    notice: [],
    facts: [],
    trace: [],
    model: '本地规则',
    tokens: 0,
    elapsed: 0,
    selected: [],
  }
  const log = new PaperRetrieval(result, input, s)
  function stop(message: string) {
    log.finish(message)
    record?.(
      '选证',
      result.basis?.range || '当前范围',
      result.facts.map((f) => f.id + ' · ' + f.label + ' · ' + f.metric).join(' / ') || message,
    )
    const targets = new Set(result.facts.filter((f) => f.endpoint).map((f) => f.source.item))
    if (result.scope && targets.size === 1) {
      const item = s.editions.find((e) => targets.has(e.id))
      if (item) result.scope.edition = { item: item.id, v: item.n, extraction: item.extractionId }
    }
    result.summary = message
    const started = startRules(log, '科研规则 v1.1')
    result.delivery = composeDelivery(result, s, q)
    log.shelf = s
    rawRules(
      log,
      started,
      textOf(result),
      result.facts.map((f) => f.id),
      result,
    )
    return result
  }
  const works = paperWorks(s)
  result.trace.push('可用研究 ' + works.length + ' 项，发表稿 ' + s.editions.length + ' 份')
  const switchCRP =
    /^(?:那么?|换成|改看|再看|看看|还有)?\s*(?:crp|c反应蛋白)\s*(?:呢|怎样|怎么样|结果呢|有变化吗)?[?？]?$/.test(
      q,
    )
  const lookup =
    /^(?:那|它的|这个(?:指标|数字|结果)的?|请给出|请问|帮我查下|看下|查看|给我)?\s*(?:原文|出处|来源|引用|在哪一页|第几页|出自哪一页|哪一页)(?:在哪(?:里|一页)?|呢|是什么|是哪里|是第几页|在第几页|位置|页码)?[?？]?$/.test(
      q,
    )
  if (lookup && !input.previous && works.length)
    return stop('请明确研究和要核验的指标，或先提问再查看出处。')
  if (!input.work && !input.previous && switchCRP && works.length)
    return stop('请明确研究或选择论文，再核对 CRP 的时间和阈值。')
  if (!works.length) return stop('当前可用资料中没有已发布的论文证据。请先发布论文或切换知识库。')
  if (
    !input.previous &&
    !input.work &&
    /^(?:那|再看|换成)?(?:正式版|初稿|预印本|v[13])呢[?？]?$/.test(q)
  )
    return stop('请明确研究或指标，再核对所问的版本。')
  const numeric = q.replace(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/g, '').match(/-?\d*\.\d+/g) || []
  const numbers = (v: Estimate) => numeric.some((n) => Number(n) === v.value)
  const status =
    /撤回|撤稿|withdraw|retract/.test(q) &&
    !/数值|结果|肺炎|crp|pneumonia|p\s*值/.test(q) &&
    !numeric.length
  const topic = subject(q)
  const multiEffect =
    /\bhr\b|风险比|生存分析|图\s*2b/.test(q) && /风险差|调整后差值|图\s*3|\ba?rd\b/.test(q)
  const counting = /人数|计数|分母|死亡数据|病例数/.test(q)
  const combined = counting && /结论|生存分析|p\s*值|风险差/.test(q)
  const explicit = multiEffect || combined ? '' : typeOf(q)
  const follow =
    /^(那|再|它|这|还有|而|同一|改看|换|两版|两个版本|另一|之前|只看|仅看|只给|仅给|为什么|为何|最早|正式版|预印本|初稿|原文|所以|哪个版本|两者|刚才|对比一下)|呢[?？]?$|前面|上面|刚才/.test(
      q,
    )
  const selected = works.find((w) => w.id === input.work)
  if (input.work && !selected) return stop('所选研究已变化，请重新选择。')
  const score = (e: Edition) => {
    const title = clean(e.fields.title)
    let value = 0
    if (
      (e.fields.doi && q.includes(clean(e.fields.doi))) ||
      (e.registration && q.includes(clean(e.registration)))
    )
      value += 50
    if (/四药|四联|瑞舒伐他汀|秋水仙碱/.test(q) && /rosuvastatin|colchicine/.test(title))
      value += 12
    if (/穿心莲|andrographis/.test(q) && /andrographis/.test(title)) value += 12
    if (/正式|期刊|journal/.test(q) && journal(e)) value += 1
    if (topic && rows(e).some((o) => subject(o.endpoint) === topic)) value += 6
    if (status && withdrawn(e)) value += 5
    if (numeric.length && rows(e).some((o) => o.estimates.some(numbers))) value += 8
    if (
      explicit &&
      explicit !== 'count' &&
      rows(e).some((o) => o.estimates.some((v) => v.metric.endsWith(explicit)))
    )
      value += 2
    return value + (q.match(/[a-z]{6,}/g) || []).filter((t) => title.includes(t)).length
  }
  log.plan(q, {
    主题: topic,
    指标意图: explicit,
    追问: follow,
    时间窗: q.match(/(\d+)\s*(?:天|日|[- ]day)/)?.[0],
    撤回查询: status,
  })
  const ranked = works
    .map((w) => ({ w, n: Math.max(...w.editions.map(score)) }))
    .sort((a, b) => b.n - a.n)
  log.rank(ranked)
  record?.(
    '召回',
    input.question.slice(0, 100),
    ranked.map(({ w, n }) => w.title.slice(0, 64) + ' · 匹配分 ' + n).join(' / '),
  )
  const prev = works.find((w) => w.id === input.previous?.work)
  const best = ranked[0]
  const clear = best.n > 0 && best.n !== ranked[1]?.n
  if (selected && clear && best.n >= 5 && best.w.id !== selected.id)
    return stop('问题指向另一项研究，请切换研究或使用自动识别。')
  // A metric or withdrawal keyword alone should not silently switch the paper in a follow-up.
  if ((switchCRP || lookup) && input.previous && (!prev || (selected && selected !== prev)))
    return stop('上轮研究已变化，请重新选择研究后再核验。')
  const continuation =
    follow &&
    prev &&
    !topic &&
    !numeric.length &&
    !/穿心莲|andrographis|10\.\d{4}|nct\d+|切到|改查|换到/.test(q)
  const work =
    selected ??
    ((switchCRP || lookup) && prev
      ? prev
      : continuation
        ? prev
        : clear
          ? best.w
          : follow && prev
            ? prev
            : works.length === 1
              ? works[0]
              : undefined)
  if (!work) return stop('请明确研究、指标或论文题名，也可在上方选择一项研究。')
  if (
    /穿心莲|andrographis/.test(q) &&
    !work.editions.some(
      (e) =>
        /andrographis|穿心莲/i.test(e.fields.title) ||
        rows(e).some((o) => /^ap[- ]extract$/i.test(o.arm)),
    )
  )
    return stop('当前研究没有可核验的穿心莲资料，请确认研究或补充对应版本。')
  if (
    /^(?:那|那么)?\s*crp\s*呢[?？]?$/.test(q) &&
    input.previous &&
    input.previous.work !== work.id
  )
    return stop('请明确研究，不能把其他研究的 CRP 结果用于上一轮。')
  const same = work.id === input.previous?.work
  const all = work.editions
  log.expand(work)
  const publishedDocs = all
    .filter((e) => historical(e) || journal(e))
    .sort((a, b) => Number(journal(b)) - Number(journal(a)) || timeline(b, a))
  const notices = all.filter((e) => e.fields.kind === '撤回声明')
  result.title = work.title
  const first = /初稿|旧稿|原稿|最早|首版|首稿|初次上传|\bv1\b/.test(q)
  const revised = /修订稿|修订版|新版预印|v3(?!\d)/.test(q)
  const pre = first || revised || /预印|旧版|preprint/.test(q)
  const pub =
    /正式|期刊|发表|出版|终稿|刊出|刊发|journal|eclinicalmedicine|published|publication/.test(q)
  const drafts = publishedDocs.filter(historical)
  const remembered = lookup && same ? input.previous?.edition : undefined
  const pinned =
    remembered &&
    publishedDocs.find(
      (e) =>
        e.id === remembered.item &&
        e.n === remembered.v &&
        e.extractionId === remembered.extraction,
    )
  if (remembered && !pinned) return stop('上轮原件或修订已不可用，请重新选择研究并核验。')
  const docs = pinned
    ? [pinned]
    : publishedDocs.some(journal) && drafts.length > 1
      ? publishedDocs.filter((e) => journal(e) || e === (revised ? drafts[0] : drafts.at(-1)))
      : publishedDocs
  log.align(all, docs, notices, { 锁定上轮原件: !!pinned, 初稿: first, 修订稿: revised })
  const broad =
    /两版|双版|各版|两个版本|两份|两次报告|发表前后|two reports|versions|两者各|对比|对照两|变化|变了吗|有何不同|为什么不同/.test(
      q,
    )
  const compare =
    (first && revised) || (pre && pub) || broad || (!pre && !pub && /比较|差异/.test(q))
  const onlyPre = pre && !pub && !compare
  const currentConflict =
    pub &&
    !pre &&
    !broad &&
    topic === 'pneumonia' &&
    /显著|统计学意义/.test(q) &&
    !explicit &&
    !/只|仅|only/.test(q) &&
    docs.some(journal) &&
    docs.some(withdrawn)
  const onlyPub = pub && !pre && !compare && !currentConflict
  const inherited =
    (follow || lookup) && same && !topic && !numeric.length ? input.previous : undefined
  const metric = explicit || (compare ? '' : inherited?.metric) || ''
  const endpoint = topic || inherited?.endpoint || ''
  result.scope = { work: work.id, endpoint, metric }
  const scope = onlyPre ? '预印本' : onlyPub ? '正式版' : compare ? '跨版比较' : '当前可用证据'
  result.basis = {
    range: pinned ? publication(pinned) : status ? '撤回状态' : scope,
    inherited: !!inherited,
    ...(lookup && pinned ? { locate: true } : {}),
  }
  if (switchCRP && same && input.previous?.endpoint && subject(input.previous.endpoint) !== 'crp') {
    result.basis.endpointSwitch = true
    result.trace.push('沿用上轮研究，单独核对 CRP 终点')
  }
  result.trace.push(
    scope + ' · ' + (metric || '主要结果') + (inherited ? ' · 沿用上轮研究与指标' : ''),
  )
  if (/(?:7\s*天|七天|7[- ]day)/.test(q) && endpoint !== 'crp')
    result.scope.endpoint = '7-day mortality'
  const add = (
    e: Edition,
    a: Anchor,
    text: string,
    measure: string,
    quote = a.excerpt,
    test?: boolean,
    outcome?: Outcome,
    estimate?: Estimate,
  ) => {
    if (result.facts.some((f) => f.source.item === e.id && f.text === text)) return
    const id = 'E' + (result.facts.length + 1)
    const source: Source = {
      library: input.library,
      item: e.id,
      v: e.n,
      page: a.page,
      index: e.anchors.indexOf(a),
      quote,
      title: e.name,
      scope: name,
      score: 1,
      paperRevision: s.revision,
      fingerprint: e.fingerprint,
      anchorStart: a.start,
      path:
        '/knowledge/' +
        input.library +
        '/' +
        e.id +
        '/preview?v=' +
        e.n +
        '&page=' +
        a.page +
        '&anchor=' +
        a.start +
        '&extraction=' +
        e.extractionId,
    }
    log.accept(e, a, measure, id, outcome)
    result.facts.push({
      id,
      label: publication(e),
      text,
      metric: measure,
      significant: test,
      endpoint: outcome?.endpoint,
      value: estimate ? [estimate.value, ...(estimate.ci || [])] : outcome?.counts,
      source,
    })
  }
  function addNotice() {
    const n = notices.find((e) => e.results?.withdrawal) ?? docs.find(withdrawn)
    const hit = n?.results?.reason ?? n?.results?.withdrawal
    if (n && hit)
      add(
        n,
        hit,
        n.results?.reason && /error of statistical analysis/i.test(hit.excerpt)
          ? '作者说明撤回原因是统计分析错误。该稿仅供追溯，请勿用作当前结论。'
          : '原件标明撤回，仅可用于历史核验，不能推及其他版本。',
        '撤回',
      )
  }
  if (/统计检验|检验名称|检验方法|更换统计方法/.test(q))
    return stop('现有证据未明确说明检验名称或选择动机，无法核实。')
  if (status) {
    addNotice()
    return stop(result.facts.length ? '撤回状态核验' : '当前可用材料不足以核验撤回状态。')
  }
  if (!docs.length) return stop('当前没有可用的研究结果，声明不能替代论文数据。')
  if (
    !topic &&
    !metric &&
    !pre &&
    !pub &&
    !compare &&
    !numeric.length &&
    !inherited &&
    !/结论|研究结果|治疗效果|有效吗|显著吗|疗效|有用吗|穿心莲/.test(q)
  )
    return stop('当前仅支持基于已提取的研究终点、版本和统计指标回答，请补充核验对象。')
  const unsupported =
    /剂量|费用|价格|副作用|不良反应|机械通气|住院时间|用药建议|推荐用药|怎么吃|年龄|性别|安全性|指南|样本量计算|随访多久/.test(
      q,
    )
  if (unsupported) return stop('已提取的结局证据不足以回答此问题，不能从其他终点推断。')
  const issues = s.findings.filter(
    (f) => f.papers.length === 2 && f.papers.every((e) => docs.includes(e)) && f.left && f.right,
  )
  const day = q.match(/(\d+)\s*(?:天|日|[- ]day)/)?.[1]
  const mismatch = (o: Outcome) => {
    if (endpoint === '7-day mortality' && !day && o.endpoint !== endpoint)
      return '不在上轮指定的 7 天时间窗内'
    if (day && !new RegExp('(?:^' + day + '-day|day ' + day + '\\b)', 'i').test(o.endpoint))
      return '与指定时间窗不符'
    if (topic && subject(o.endpoint) !== topic) return '与本轮所问研究终点不符'
    if (
      !topic &&
      inherited?.endpoint &&
      ![subject(o.endpoint), o.endpoint].includes(inherited.endpoint as Topic)
    )
      return '与上轮继承的研究终点不符'
    if (/四药|四联/.test(q) && o.arm.split('+').length < 3) return '与指定治疗组不符'
    return ''
  }
  const matches = (o: Outcome) => !mismatch(o)
  const splitEndpoints = numeric.length > 0 && /串行|纠错|肺炎.*crp|crp.*肺炎/.test(q)
  if (
    splitEndpoints ||
    (numeric.length &&
      topic === 'pneumonia' &&
      docs.some((e) =>
        rows(e).some((o) => subject(o.endpoint) === 'crp' && o.estimates.some(numbers)),
      ))
  ) {
    for (const e of docs.filter((e) =>
      onlyPub ? journal(e) : onlyPre ? historical(e) && e === drafts.at(-1) : false,
    )) {
      const relevant = rows(e).filter((o) => ['pneumonia', 'crp'].includes(subject(o.endpoint)))
      if (relevant.length !== 2 || !relevant.some((o) => o.estimates.some(numbers))) continue
      for (const o of relevant) {
        const v = o.estimates.find((v) => v.metric === 'P')
        if (v)
          add(
            e,
            v.anchor,
            outcomeName(o.endpoint) + '，' + describe(v) + '。',
            'P',
            v.quote,
            significant(v),
            o,
            v,
          )
      }
      if (withdrawn(e)) {
        result.notice.push('已撤回稿仅供历史核验。')
        addNotice()
      }
      return stop('请分别核对肺炎发生率和 CRP 的表格行，二者不能互作出处。')
    }
  }
  const numericMatch = docs.some((e) =>
    rows(e).some((o) => matches(o) && o.estimates.some(numbers)),
  )
  if (
    numeric.length &&
    !numericMatch &&
    !/小于|大于|阈值/.test(q) &&
    !q.includes('doi') &&
    !docs.some((e) => e.fields.doi && q.includes(clean(e.fields.doi)))
  )
    return stop('当前可用证据无法核实这个数字，请核对版本和指标。')
  const aligned = issues.filter(
    (f) =>
      matches(f.left!) &&
      (!numericMatch || [f.left!, f.right!].some((o) => o.estimates.some(numbers))),
  )
  if (aligned.length > 1) return stop('匹配到多组版本或终点，请指定需要核验的研究终点和版本。')
  const target = aligned[0]
  const picked = target
    ? target.papers.map((e, i) => ({ e, o: (i ? target.right : target.left)! }))
    : docs.flatMap((e) =>
        rows(e)
          .filter(matches)
          .map((o) => ({ e, o })),
      )
  const expandNumber =
    numericMatch &&
    !!target &&
    (/纠错|纠正|脚注|勘误|标为|归位|分别|列对|写成|哪个版本|实际|对照结果|调整后/.test(q) ||
      compare ||
      (/a?rd/.test(q) && pub))
  const chosen = picked.filter(
    ({ o }) => !numericMatch || expandNumber || o.estimates.some(numbers),
  )
  const narrowed = chosen.filter(({ e }) =>
    onlyPre
      ? historical(e) &&
        (!first || e === drafts.at(-1)) &&
        (!revised || (drafts.length > 1 && e === drafts[0]))
      : onlyPub
        ? journal(e)
        : true,
  )
  for (const e of docs)
    for (const o of rows(e)) {
      if (!picked.some((x) => x.e === e && x.o === o))
        log.reject(e, o, mismatch(o) || '不在本轮跨稿对齐的证据组中')
      else if (!chosen.some((x) => x.e === e && x.o === o)) log.reject(e, o, '与指定数值不符')
      else if (!narrowed.some((x) => x.e === e && x.o === o)) log.reject(e, o, '与指定稿别不符')
    }
  const correction =
    numericMatch && chosen.length > 0 && !narrowed.some(({ o }) => o.estimates.some(numbers))
  result.basis.correction = correction
  result.basis.numeric = numericMatch
  const correctPair =
    correction &&
    !!target &&
    onlyPub &&
    (!explicit || explicit === 'P') &&
    /对吗|是不是|证明|正确吗|是正式版的?吗/.test(q) &&
    !/只|仅/.test(q)
  const usable = correctPair ? picked : correction ? chosen : narrowed
  if (!usable.length) return stop('当前可用材料中没有该版本或终点的可核验证据，无法给出对应结论。')
  if (
    !target &&
    usable.length > 1 &&
    new Set(usable.map(({ o }) => o.arm + '|' + o.endpoint)).size > 1
  ) {
    const four = usable.filter(
      ({ o }) => o.arm.split('+').length >= 3 && o.endpoint === '28-day mortality',
    )
    if (four.length === 1 && /四药|四联/.test(q)) usable.splice(0, usable.length, ...four)
    else return stop('匹配到多个终点或治疗组，请指明终点、时间和组别。')
  }
  record?.(
    '稿件对齐',
    scope + ' · ' + (metric || endpoint || '主要终点'),
    usable.map(({ e, o }) => e.fields.kind + ' v' + e.n + ' · ' + o.endpoint).join(' / '),
  )
  const paired = !!target && usable.length > 1
  if (target && paired) {
    result.decision = {
      issueId: target.issueId,
      status: target.status,
      category: target.category,
      guards: target.papers.map((e) => ({ item: e.id, v: e.n })),
    }
  }
  if (!target && usable.length > 1) return stop('不同版本的证据无法可靠对齐，请指定一个版本核验。')
  if (compare && !paired && !numericMatch)
    result.notice.push(
      '当前证据只支持单版核验，' +
        (journal(usable[0].e) ? '缺少预印本对应证据' : '缺少另一稿对应证据') +
        '，无法完成双版比较。',
    )
  const ignored = target?.status === '已忽略'
  result.basis.ignored = ignored
  result.basis.partial = compare && !paired && !numericMatch
  const incomplete = target?.status === '证据不足' || target?.category === '证据不足'
  let list = usable.sort((a, b) => docs.indexOf(a.e) - docs.indexOf(b.e))
  if ((ignored || incomplete) && !compare && !numericMatch) list = list.slice(0, 1)
  if (!docs.some(journal) && !onlyPre && !correction)
    result.notice.push('当前可用材料中没有可核验的正式版结果，以下仅限预印本记录。')
  if (correction) result.notice.push('所查数字与指定版本不符。以下标明可核实的实际出处。')
  if (
    target &&
    paired &&
    !ignored &&
    !incomplete &&
    (!numericMatch || expandNumber) &&
    metric !== 'count'
  ) {
    result.basis.governanceNotice = target.category + ' · ' + target.status + '。' + target.reason
    result.notice.push(result.basis.governanceNotice)
    result.trace.push('治理结果 · ' + target.status)
  }
  if (incomplete) {
    result.trace.push('治理结果 · 证据不足，不推断跨版结论')
    if (list.length === 1) result.basis.partial = true
    result.notice.push('可比证据不足，仅列原始记录，不推断跨版结论。')
  }
  if (target && paired && metric && metric !== 'P')
    result.trace.push('治理结果 · ' + target.status + '，按指定指标筛选')
  if (
    combined &&
    !ignored &&
    !incomplete &&
    paired &&
    list.length === 2 &&
    list[0].o.counts.join() === list[1].o.counts.join()
  )
    result.notice.push('两版报告的事件数和分母一致。')
  if (ignored) result.trace.push('已排除误报，不采用原告警')
  record?.(
    '治理决定',
    target?.issueId || scope,
    result.decision
      ? result.decision.status +
          ' · ' +
          result.decision.category +
          ' · ' +
          (result.basis.governanceNotice || list.map((x) => x.e.fields.kind).join('、'))
      : '本次无跨版治理决定',
    result.decision ? '完成' : '跳过',
  )
  log.govern({
    裁定编号: target?.issueId,
    状态: target?.status,
    类型: target?.category,
    采用: !!result.decision,
    跨版: paired,
    限制首项: !!((ignored || incomplete) && !compare && !numericMatch),
  })
  for (const { e, o } of usable)
    if (!list.some((x) => x.e === e && x.o === o)) log.reject(e, o, '治理限制，仅保留首项')
  for (const { e, o } of list) {
    const label = outcomeName(o.endpoint)
    result.scope.endpoint = o.endpoint
    const values = o.estimates.filter((v) =>
      numericMatch && !expandNumber && !correctPair
        ? numbers(v)
        : (expandNumber && (numbers(v) || (v.metric === 'aRD' && /调整后/.test(q)))) ||
          (metric
            ? metric === 'count' || v.metric.endsWith(metric)
            : v.metric !== 'aRR' || (!compare && !combined && !expandNumber)),
    )
    for (const v of o.estimates)
      if (!values.includes(v) || metric === 'count')
        log.excludeMetric(
          e,
          o,
          v,
          metric === 'count'
            ? '按要求仅提取组别计数'
            : numericMatch && !expandNumber && !correctPair
              ? '与指定数值不符'
              : metric
                ? '与指定统计指标不符'
                : '本轮比较未要求该调整指标',
        )
    if (!values.length) continue
    if (metric === 'count' || combined) {
      const control = e.anchors.find(
        (a) =>
          a.page === values[0].anchor.page &&
          a.excerpt.includes(o.counts[1]) &&
          a.excerpt.includes(o.control),
      )
      if (control && control !== values[0].anchor) {
        add(
          e,
          values[0].anchor,
          label + '，' + o.arm + ' ' + o.counts[0] + '。',
          'count',
          undefined,
          undefined,
          o,
        )
        add(
          e,
          control,
          label + '，' + o.control + ' ' + o.counts[1] + '。',
          'count',
          undefined,
          undefined,
          o,
        )
      } else
        add(
          e,
          values[0].anchor,
          label + '：' + o.arm + ' ' + o.counts[0] + '，' + o.control + ' ' + o.counts[1] + '。',
          'count',
          undefined,
          undefined,
          o,
        )
    }
    if (metric !== 'count')
      for (const v of values) {
        const test = significant(v)
        if (test === undefined) {
          log.excludeMetric(e, o, v, '统计量超出有效范围或区间不可核验')
          continue
        }
        const text =
          label +
          '，' +
          o.arm +
          ' 对照 ' +
          o.control +
          '，' +
          describe(v) +
          '，' +
          (test ? '达到统计显著性。' : '未达到统计显著性，不能据此断定无效。')
        add(e, v.anchor, text, v.metric, v.quote, test, o, v)
      }
  }
  if (!result.facts.length) {
    result.notice = []
    return stop('该版本中未找到所问指标的可靠证据，不能用其他统计量代替。')
  }
  if (
    metric &&
    paired &&
    !numericMatch &&
    new Set(result.facts.map((f) => f.source.item)).size === 1
  ) {
    result.basis.partial = true
    result.notice.push('另一版本未提取到该指标，不能作同口径比较。')
  }
  if (
    numericMatch &&
    metric &&
    metric !== 'count' &&
    !result.facts.some((f) => f.metric.endsWith(metric))
  )
    result.notice.push('该数字对应的统计指标与问题不符，请按下方原文核对。')
  if (
    result.facts.some((f) => all.some((e) => e.id === f.source.item && withdrawn(e))) ||
    ((ignored || incomplete) && paired && usable.some(({ e }) => withdrawn(e)))
  ) {
    result.notice.unshift('涉及已撤回稿件，历史数字不得作为当前结论。')
    addNotice()
  }
  result.trace.push('保留 ' + result.facts.length + ' 个观点，逐条绑定原文')
  const primary = result.facts[0]
  if (numericMatch) result.scope.metric = primary.metric.replace(/^a/, '')
  if (
    !numericMatch &&
    !metric &&
    result.facts.some((f) => f.metric === 'HR') &&
    result.facts.some((f) => f.metric === 'RD')
  ) {
    const estimates = list.find((x) => journal(x.e))?.o.estimates
    const hr = estimates?.find((v) => v.metric === 'HR')
    const rd = estimates?.find((v) => v.metric === 'RD')
    if (hr && rd && significant(hr) && hr.value < 1 && significant(rd) === false) {
      const cite = (m: string) => result.facts.find((f) => f.metric === m)?.id
      const draft = result.facts.find((f) => f.metric === 'aRD')
      const preface =
        draft && !ignored && !incomplete
          ? '预印本的调整后风险差' +
            (draft.significant === false ? '未达显著' : '达到显著') +
            ' [' +
            draft.id +
            ']。'
          : ''
      return stop(
        '正式版的死亡风险比（HR）显著低于 1 [' +
          cite('HR') +
          ']，但绝对风险差未达显著 [' +
          cite('RD') +
          ']。' +
          preface,
      )
    }
  }
  const initial = result.facts[1]
  if (
    paired &&
    !incomplete &&
    !ignored &&
    primary.metric === 'P' &&
    initial?.metric === 'P' &&
    journal(list[0].e) &&
    historical(list[1].e)
  ) {
    const current =
      '正式版报告的' +
      outcomeName(primary.endpoint || '') +
      '组间差异' +
      (primary.significant ? '达到' : '未达到') +
      '统计显著性（P = ' +
      primary.value?.[0] +
      '）[E1]。'
    const draft = '预印本报告 P = ' + initial.value?.[0] + ' [E2]。'
    if (
      !numericMatch &&
      target?.category === '结果一致' &&
      primary.value?.[0] === initial.value?.[0]
    )
      return stop(current + '预印本的这一指标与正式版一致 [E2]。')
    if (correctPair) return stop('所查数字来自预印本 [E2]。' + current)
    if (!numericMatch && target?.category === '显著性变化') {
      const notice = result.facts.find(
        (f) => f.metric === '撤回' && f.text.includes('统计分析错误'),
      )
      const reason =
        notice && /为什么|原因|为何|怎么会/.test(q)
          ? '作者在撤回声明中说明原统计分析有误 [' +
            notice.id +
            ']，现有摘录不足以还原具体计算过程。'
          : ''
      return stop(
        current + draft + reason + (primary.significant === false ? '未达显著不能证明无效。' : ''),
      )
    }
  }
  if (
    !numericMatch &&
    primary.metric === 'P' &&
    result.facts.filter((f) => f.endpoint).length === 1
  ) {
    const e = list[0].e
    const tag = e.name.match(/[-_.](v\d+)\.pdf$/i)?.[1]
    const version = journal(e) ? '正式版' : tag ? '预印本 ' + tag : '预印本'
    const limit = incomplete
      ? '跨版证据不足。'
      : !paired && !drafts.length && !onlyPre && journal(e)
        ? '缺少可比较的预印本。'
        : ''
    return stop(
      limit +
        version +
        '报告的' +
        outcomeName(primary.endpoint || '') +
        '组间差异' +
        (primary.significant ? '达到' : '未达到') +
        '统计显著性（P = ' +
        primary.value?.[0] +
        '）[' +
        primary.id +
        ']。',
    )
  }
  if (!numericMatch && metric !== 'count' && result.facts.length === 1)
    return stop(
      primary.label.split(' · ')[0] +
        '的 ' +
        primary.metric +
        (primary.significant === false ? ' 未达统计显著性' : ' 达到统计显著性') +
        ' [' +
        primary.id +
        ']。',
    )
  return stop(
    correction
      ? '已纠正版本归属'
      : numericMatch
        ? '数字出处核验'
        : metric === 'count' &&
            paired &&
            list.length === 2 &&
            list[0].o.counts.join() === list[1].o.counts.join()
          ? '两版报告的事件数和分母一致。'
          : onlyPre
            ? '仅核验预印本'
            : onlyPub
              ? '仅核验正式版'
              : paired && list.length > 1
                ? '按版本核对研究结果'
                : '当前可核验的结果',
  )
}
export function textOf(a: PaperAnswer) {
  if (a.delivery) return bodyOf(a.delivery)
  return [
    a.summary,
    ...a.notice,
    ...a.facts.map(
      (f) => f.label + ' · ' + f.text + ' [' + f.id + '，第 ' + f.source.page + ' 页]',
    ),
  ].join('\n')
}
