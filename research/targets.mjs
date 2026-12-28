// Parse the comparison axis separately from the measures. A pair of figures
// in one article is not a cross-edition request.
const clean = (s) =>
  (s || '').normalize('NFKC').toLowerCase().replace(/[−–]/g, '-').replace(/\s/g, '')
const historical =
  /初稿|首稿|首版|旧稿|旧版|最早|早期|预印|原稿|初次上传|历史|撤回[之以]?前|medrxiv|preprint|withdrawndraft|v1/
const published =
  /期刊|正式|出版|终稿|定稿|刊出|刊发|发表(?:稿|版|的|时|$|[,，。])|论文发表|见刊|journal|published|publication|eclinicalmedicine/
const cross =
  /两(?:个|种|份|次)?(?:版|稿|材料|报告|来源)|不同版本|各版|发表前后|出版前后|两者各|各自.{0,6}版本|两份.{0,10}(?:结论|来源)|tworeports|versions|compare.*(?:preprint|publication)/
const negative =
  /(?:不要|不用|不含|不看|无需|排除|不需要|不讨论|不比较|别列|not(?:the)?|exclude)[^,，。;；？?]*/g
function identify(q) {
  const a = /四药|gait[aá]n|rosuvastatin|eclinicalmedicine/.test(q)
  const b = /穿心莲|wanaratna|andrographis/.test(q)
  if (a || b) return a === b ? null : a ? 'A' : 'B'
  if (/死亡|风险差|风险比|图2b|mortality|hazardratio|\bhr\b/.test(q)) return 'A'
  if (/肺炎|crp|pneumonia/.test(q)) return 'B'
  return null
}
function measures(text, work) {
  const q = text.replace(negative, '')
  const hits = new Set()
  const number =
    /人数|病例数|例数|事件数|几人|多少人|计数|分子|分母|死亡数|样本量|counts|armsizes/.test(q)
  if (number) hits.add(work === 'B' ? 'pneumonia_counts' : 'death_28d_counts')
  if (
    /风险差|绝对差值|调整后(?:差值|效应)|ard|\brd\b|图3|fig(?:ure)?\.?3|riskdifference/.test(
      q.replaceAll('hazardratio', ''),
    )
  )
    hits.add('RD')
  if (/风险比|hr|生存分析|图2b|fig(?:ure)?\.?2b|hazardratio/.test(q)) hits.add('HR')
  if (/crp|c反应/.test(q)) hits.add('crp_day5_p')
  if (
    work === 'B' &&
    ((/肺炎|pneumonia/.test(q) && !number) ||
      (/p值|p-value|pvalue|p[=<>]/.test(q) && !hits.has('crp_day5_p')))
  )
    hits.add('pneumonia_p')
  return [...hits]
}
export function targets(input) {
  const text = clean(input.question),
    prev = clean(input.previous)
  const q = text.replace(negative, '')
  const work = identify(q) || input.work
  // Separate a secondary status request from the edition of the statistic.
  const clauses = q.split(/[,。?;]|再列|再查|顺带|另外/).filter(Boolean)
  const info = /撤回|撤稿|状态|withdraw|现行依据|检验名称/
  const statistical = clauses.filter((c) => !info.test(c) || measures(c, work).length)
  const axis = statistical.some(
    (c) => measures(c, work).length && (published.test(c) || historical.test(c)),
  )
    ? statistical.join(',')
    : q
  const old = historical.test(axis),
    pub = published.test(axis)
  // Paired requests such as "old CRP, then published pneumonia" are not
  // a request for all four cells in the Cartesian product.
  const cells = statistical.flatMap((c) => {
    const pre = historical.test(c),
      journal = published.test(c)
    if (pre === journal) return []
    return measures(c, work).map((metric) => ({ metric, edition: pre ? 'pre' : 'journal' }))
  })
  const distinct =
    work === 'B' &&
    cells.length === 2 &&
    cells[0].edition !== cells[1].edition &&
    cells[0].metric !== cells[1].metric &&
    measures(q, work).length === 2
  const bound = distinct ? cells : []
  const compare = (old && pub) || cross.test(q) || (!pub && !old && /对比|比较.*稿|前后/.test(q))
  const edition = compare || old === pub ? '' : old ? 'pre' : 'journal'
  const inherited =
    !!prev &&
    !!work &&
    (!identify(prev) || identify(prev) === work) &&
    (!input.work || work === input.work)
  const follow =
    inherited &&
    !!edition &&
    /^(那|那么|换成|再看|改看|如果是|同一|前面|刚才|上面)|^(期刊版|预印本|旧稿|旧版|正式版)(呢|如何|怎么说|是多少)/.test(
      q,
    )
  let metrics = measures(q, work)
  const before = measures(prev, work)
  if (
    follow &&
    inherited &&
    (!metrics.length || (!/肺炎|crp/.test(q) && /刚才|同一|那个/.test(q)))
  ) {
    const prior = before.length ? before : input.priorMetric ? [input.priorMetric] : []
    if (prior.length) metrics = prior
  }
  const status = info.test(q)
  const specificTest = status && /检验(?:方法|名|类型)?|统计方法|statisticaltest/.test(text)
  const only = /只|仅|限于|单独|only|just/.test(q)
  const broad = /结论|为何.*显著|主要效应|主要分析|因为|死亡数据|mortalityeffects/.test(q)
  const correction =
    /图[0-9][a-z]?报的?是|脚注|写成|纠错|勘误|误引|归属|串行|标为|检查出处|当作/.test(q)
  return {
    q,
    text,
    work,
    edition,
    compare,
    metrics,
    previous: inherited ? input.previous : '',
    follow,
    status,
    specificTest,
    bound,
    only,
    broad,
    correction,
  }
}
