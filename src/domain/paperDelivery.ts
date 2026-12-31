import type { Claim, PaperAnswer, Shelf } from './paperQA'
import { endpointName, statistic, versionName } from './paperReview'
import { evidenceRow } from './paperEvidence'
import type { Outcome } from './paperClaims'

type Purpose = '结论' | '关键数据' | '版本解释' | '适用边界' | '引用建议' | '待补充'
type Role = '正式依据' | '历史对照' | '撤回依据' | '单稿记录'
export type Paragraph = {
  id: string
  purpose: Purpose
  heading?: string
  text: string
  scope: string
  citations: { id: string; role: Role }[]
}
export type Delivery = {
  version: '1.1'
  method: '受约束生成' | '本地规则' | '模型审核证据，规则成文' | '历史回放'
  paragraphs: Paragraph[]
  governance?: string
  risks: string[]
  references: {
    id: string
    version: string
    role: Role
    item: string
    revision: number
    page: number
    start?: number
    fingerprint?: string
    metric: string
    endpoint?: string
    value?: Claim['value']
    groups?: Pick<Outcome, 'arm' | 'control' | 'counts'>
  }[]
}

export function sentence(p: Paragraph) {
  const refs = p.citations.map((c) => '[' + c.id + ']').join('')
  return (
    (p.heading ? p.heading + '\n' : p.purpose === '引用建议' ? '建议引用｜' : '') + p.text + refs
  )
}
export function bodyOf(d: Delivery) {
  return [...d.paragraphs.map(sentence), d.governance].filter(Boolean).join('\n\n')
}

function counts(o?: Outcome) {
  if (!o || !o.counts.every((c) => /^\d+\/[1-9]\d*$/.test(c))) return
  const [[n, a], [m, b]] = o.counts.map((c) => c.split('/').map(Number))
  if (![a, b, n, m].every(Number.isSafeInteger) || n > a || m > b) return
  const direction = n * b < m * a ? '较低' : n * b > m * a ? '较高' : '相同'
  return { direction, pair: o.counts.join(' 对 '), a, b, n, m }
}
function isAP(o?: Outcome) {
  return !!o && /^ap[- ]extract$/i.test(o.arm) && /^placebo$/i.test(o.control)
}

// Compose only at planning time. Never call this to hydrate a historical turn.
export function composeDelivery(a: PaperAnswer, s: Shelf, q: string): Delivery {
  const paragraphs: Paragraph[] = []
  const d: Delivery = {
    version: '1.1',
    method: '本地规则',
    paragraphs,
    governance:
      a.decision && a.basis?.governanceNotice
        ? a.decision.category + ' · ' + a.decision.status
        : undefined,
    risks: [...a.notice],
    references: [],
  }
  const entries = a.facts.map((f) => {
    const x = f.source
    const e = s.editions.find((e) => e.id === x.item)
    if (!e || x.library !== a.library || !evidenceRow(e, f, a.revision))
      throw Error('观点与原文无法对应，请核对当前库的稿别和修订。')
    const role: Role =
      f.metric === '撤回'
        ? '撤回依据'
        : e.fields.kind === '正式版'
          ? '正式依据'
          : e.fields.kind === '预印本'
            ? '历史对照'
            : '单稿记录'
    const version = versionName(e)
    const o = e.results?.outcomes.find(
      (o) =>
        o.endpoint === f.endpoint &&
        o.estimates.some(
          (v) =>
            v.metric === f.metric &&
            v.anchor.start === x.anchorStart &&
            v.anchor.page === x.page &&
            v.quote === x.quote,
        ),
    )
    d.references.push({
      id: f.id,
      role,
      version,
      item: x.item,
      revision: x.v,
      page: x.page,
      start: x.anchorStart,
      fingerprint: x.fingerprint,
      metric: f.metric,
      endpoint: f.endpoint,
      value: f.value?.slice() as Claim['value'],
      groups: o && { arm: o.arm, control: o.control, counts: [...o.counts] },
    })
    return { f, role, version, o, old: !!e.results?.withdrawal }
  })
  type Entry = (typeof entries)[number]
  const put = (purpose: Purpose, text: string, ...rows: Entry[]) => {
    paragraphs.push({
      id: 'C' + (paragraphs.length + 1),
      purpose,
      text,
      scope: rows.length
        ? [
            ...new Set(
              rows.map((x) =>
                [x.version, x.f.endpoint && endpointName(x.f.endpoint)].filter(Boolean).join(' · '),
              ),
            ),
          ].join(' / ')
        : a.basis?.range || '当前可用材料',
      citations: rows.map(({ f, role }) => ({ id: f.id, role })),
    })
  }
  if (!entries.length) {
    put(
      '待补充',
      a.summary + (/请/.test(a.summary) ? '' : '请补充对应稿件或指定可核验的研究终点。'),
    )
    return d
  }
  const data = entries.filter((t) => t.role !== '撤回依据')
  const withdrawal = entries.find((t) => t.role === '撤回依据')
  const current = data.find((t) => t.role === '正式依据')
  const draft = data.find((t) => t.role === '历史对照')
  const narrow =
    a.decision?.status === '证据不足' || a.decision?.category === '证据不足' || a.basis?.ignored
  const pair = current && draft && !narrow && a.decision && current.f.endpoint === draft.f.endpoint
  const correction = a.basis?.correction || a.notice.some((n) => n.includes('不符'))
  const cite = /引用|综述|写成|改写|标为/.test(q)
  const detailed = !a.scope?.metric && !a.basis?.numeric && !/只看|仅看|只问|只给|出处/.test(q)
  const p = current?.f
  const ap = p?.endpoint === 'Pneumonia' && p.metric === 'P' && isAP(current?.o)
  const observed = counts(current?.o)
  const hr = data.find((t) => t.role === '正式依据' && t.f.metric === 'HR')
  const rd = data.find((t) => t.role === '正式依据' && t.f.metric === 'RD')
  const explainRisk =
    hr &&
    rd &&
    hr.f.endpoint === rd.f.endpoint &&
    hr.f.significant &&
    Number(hr.f.value?.[0]) < 1 &&
    rd.f.significant === false
  const fullAP = current && ap && observed && (detailed || correction || cite)
  const equalP =
    pair &&
    p?.metric === 'P' &&
    draft.f.metric === 'P' &&
    p.value?.[0] === draft.f.value?.[0] &&
    !fullAP
  if (equalP && !a.basis?.numeric) {
    put(
      '结论',
      endpointName(p.endpoint || '') + ' 的统计结果一致，两版均报告 P = ' + p.value?.[0] + '。',
      current,
      draft,
    )
  }
  if (correction && pair && ap && draft.f.metric === 'P' && a.basis?.range === '正式版') {
    put(
      '结论',
      '所查数字来自预印本。不能把预印本的 P = ' +
        draft.f.value?.[0] +
        ' 写成正式版结果。正式版报告的是 P = ' +
        p.value?.[0] +
        '。',
      draft,
      current,
    )
  } else if (correction)
    put('结论', a.notice.find((n) => n.includes('不符')) || '请更正数字的版本归属。')
  if (withdrawal && data.length && /撤回声明.*(?:当作|作为|数据|数值|出处)/.test(q))
    put(
      '适用边界',
      '撤回声明仅用于核对稿件状态和撤回原因。论文数据应引用对应稿件的结果表。',
      withdrawal,
    )
  if (
    pair &&
    data.every((t) => t.f.metric === 'count') &&
    p?.value?.length === 2 &&
    p.value.join() === draft.f.value?.join()
  )
    put('结论', '两版报告的事件数和分母一致。', ...data)
  if (explainRisk)
    put(
      '结论',
      '要区分两种指标。随访期间的瞬时死亡风险显著降低，但 ' +
        endpointName(hr.f.endpoint || '') +
        '的绝对风险差未达显著。',
      hr,
      rd,
    )
  if (fullAP) {
    const { direction, a: total, b, n, m } = observed
    const lower = direction === '较低'
    const lead =
      p.significant && lower
        ? '正式版报告穿心莲组的肺炎发生率显著较低。'
        : '正式版不支持“穿心莲能显著降低肺炎发生率”这一结论。'
    put(
      '结论',
      (correction ? '' : lead) +
        '穿心莲组 ' +
        total +
        (n === 0 ? ' 人中无人发生肺炎，安慰剂组 ' : ' 人中有 ' + n + ' 人发生肺炎，安慰剂组 ') +
        b +
        ' 人中有 ' +
        m +
        ' 人发生肺炎。' +
        (lower ? '穿心莲组观察到的发生率较低，' : '') +
        '组间差异' +
        (p.significant ? '达到' : '未达到') +
        '统计显著性（P = ' +
        p.value?.[0] +
        '）。',
      current,
    )
  }
  // A source lookup leads with the requested number; evidence IDs stay scoped to the turn.
  const lookup = a.basis?.numeric && !correction && /出处|出自|来自|哪个版本|哪一版/.test(q)
  const requested = lookup
    ? data.find(
        (t) =>
          t.f.metric === 'P' &&
          (q.match(/\d*\.\d+/g) || []).some((n) => Number(n) === t.f.value?.[0]),
      )
    : undefined
  const ordered = requested ? [requested, ...data.filter((t) => t !== requested)] : data
  if (
    pair &&
    !fullAP &&
    !requested &&
    !correction &&
    p?.metric === 'P' &&
    draft.f.metric === 'P' &&
    p.significant !== draft.f.significant
  ) {
    put(
      '结论',
      '两版对' +
        endpointName(p.endpoint || '') +
        '的统计判断不同。按 0.05 的显著性标准，' +
        (p.significant ? '正式版达到显著，预印本未达显著。' : '预印本达到显著，正式版未达显著。'),
      current,
      draft,
    )
  }
  for (const t of ordered) {
    if (
      (fullAP && t === current) ||
      (equalP && !a.basis?.numeric && (t === current || t === draft))
    )
      continue
    const { f, version, o } = t
    const label = version + (t.old ? '（已撤回，仅供追溯）' : '')
    const position = data.length === 1 || requested ? '第 ' + f.source.page + ' 页' : ''
    const where = label + position
    const endpoint = endpointName(f.endpoint || '')
    if (a.basis?.locate && data.length === 1 && f.metric !== 'count' && f.value?.length) {
      const e = s.editions.find((e) => e.id === f.source.item)!
      const anchor = evidenceRow(e, f, a.revision)!
      const location = anchor.locator || anchor.section
      put(
        '结论',
        '见' +
          where +
          (location ? ' 的 ' + location : '') +
          '（' +
          e.name +
          '）。' +
          endpoint +
          '对应的原文数据为 ' +
          statistic(f) +
          '。',
        t,
      )
      continue
    }
    const purpose = t.role === '历史对照' && current ? '版本解释' : '关键数据'
    if (f.metric === 'P') {
      if (t === requested) {
        put('结论', 'P = ' + f.value?.[0] + ' 出自' + where + '的' + endpoint + '结果行。', t)
        continue
      }
      const same = pair && t === draft && current?.f.metric === 'P'
      const matched = same && isAP(o) && isAP(current.o) && counts(o) && observed
      const context =
        matched && fullAP
          ? (o!.counts.join() === current.o!.counts.join()
              ? '两版报告的事件数和分母一致，'
              : '两版报告的事件数或分母不同，请分别核对。') +
            label +
            (p.value?.[0] === f.value?.[0] ? '同样报告 ' : '则报告 ')
          : where +
            '报告的' +
            endpoint +
            '组间差异' +
            (f.significant ? '达到' : '未达到') +
            '统计显著性，'
      put(
        purpose,
        context + 'P = ' + f.value?.[0] + '。',
        ...(matched && fullAP ? [current, t] : [t]),
      )
    } else if (f.value?.length === 3 && f.metric !== 'count') {
      const [v, l, h] = f.value.map(Number)
      const diff = f.metric.endsWith('RD')
      const limit = diff ? 0 : 1
      const meaning = l > limit ? '高于' : h < limit ? '低于' : '包含'
      const unit = diff ? '，即 ' + Number((v * 100).toFixed(3)) + ' 个百分点' : ''
      const metric =
        (
          {
            HR: '瞬时风险比',
            RD: '绝对风险差',
            aRD: '调整后风险差',
            aRR: '调整后相对风险',
            RR: '相对风险',
            OR: '比值比',
          } as Record<string, string>
        )[f.metric] || ''
      put(
        purpose,
        where +
          '报告的 ' +
          endpoint +
          '指标为' +
          metric +
          ' ' +
          statistic(f) +
          unit +
          '。区间' +
          meaning +
          ' ' +
          limit +
          '，' +
          (f.significant ? '达到' : '未达到') +
          '统计显著性。',
        t,
      )
    } else if (
      f.metric === 'count' &&
      f.endpoint === 'Pneumonia' &&
      /^肺炎发生率：AP[- ]extract /i.test(f.text) &&
      f.text.includes('Placebo') &&
      f.value?.length === 2
    ) {
      put(
        purpose,
        where + '记录的肺炎例数为穿心莲组 ' + f.value[0] + '、安慰剂组 ' + f.value[1] + '。',
        t,
      )
    } else put(purpose, where + '记录的' + f.text, t)
  }
  if (withdrawal) {
    const reason = withdrawal.f.text.includes('统计分析错误')
    put(
      '版本解释',
      reason
        ? '作者在撤回声明中说明原统计分析有误，初稿已撤回，仅供追溯。' +
            (fullAP || /为什么|原因|为何/.test(q) ? '现有材料无法确定具体调整了哪项统计检验。' : '')
        : withdrawal.f.text,
      withdrawal,
    )
  }
  if (pair && explainRisk)
    put(
      '适用边界',
      '预印本使用调整后的指标，两版统计口径不同，不能据此判断疗效反转。HR 也不能直接换算成死亡率下降的百分点。',
      hr,
      rd,
      draft,
    )
  if (equalP && a.basis?.numeric) put('版本解释', '两版在这一指标上的 P 值一致。', current, draft)
  if (fullAP) {
    if ((pair || cite || correction) && !narrow)
      put(
        '引用建议',
        '该研究中，穿心莲组与安慰剂组的肺炎发生率为 ' +
          observed.pair +
          '，组间差异' +
          (p.significant ? '达到' : '未达到') +
          '统计学显著性（P = ' +
          p.value?.[0] +
          '）。',
        current,
      )
    if (!p.significant)
      put('适用边界', '这项结果不足以证明两组没有差异，也不能据此判定穿心莲无效。', current)
    if (!draft && !narrow && !a.basis?.partial && detailed && !/仅|只/.test(q))
      put('待补充', '目前只能核验正式版。请补充同一研究的预印本再比较。')
  }
  if (fullAP && pair && !correction) {
    const history = paragraphs.find((p) => p.purpose === '版本解释')
    if (history) history.heading = '为什么会看到另一种说法？'
    const advice = paragraphs.find((p) => p.purpose === '引用建议')
    if (advice) advice.heading = '建议引用正式版，综述中可以这样写'
  }
  if (explainRisk) {
    const evidence = paragraphs.find((p) => p.purpose === '关键数据')
    if (evidence) evidence.heading = '两个指标分别说明什么？'
    const comparison = paragraphs.find((p) => p.purpose === '版本解释')
    if (comparison && pair) comparison.heading = '和预印本相比，结论反转了吗？'
  }
  for (const n of d.risks) {
    if (n === a.basis?.governanceNotice || n.includes('不符') || (withdrawal && n.includes('撤回')))
      continue
    if (!paragraphs.some((p) => p.text.includes(n))) put('适用边界', n)
  }
  return d
}

// Check the saved turn against its own bindings, without querying today's library.
export function consistentDelivery(a: PaperAnswer) {
  const d = a.delivery
  if (!d || !d.paragraphs.length || d.references.length !== a.facts.length) return false
  const ids = new Set(d.references.map((r) => r.id))
  if (!consistentNumbers(d)) return false
  return (
    ids.size === a.facts.length &&
    d.paragraphs.every(
      (p, i) =>
        p.id === 'C' + (i + 1) &&
        p.text.trim() &&
        p.citations.every((c) => d.references.some((r) => r.id === c.id && r.role === c.role)),
    ) &&
    d.references.every((r) => {
      const f = a.facts.find((f) => f.id === r.id)
      if (!f || !d.paragraphs.some((p) => p.citations.some((c) => c.id === r.id))) return false
      const x = f.source
      return (
        x.library === a.library &&
        x.paperRevision === a.revision &&
        x.item === r.item &&
        x.page === r.page &&
        x.v === r.revision &&
        x.anchorStart === r.start &&
        x.fingerprint === r.fingerprint &&
        f.metric === r.metric &&
        f.endpoint === r.endpoint &&
        JSON.stringify(f.value) === JSON.stringify(r.value)
      )
    })
  )
}

// Numeric support is evaluated before considering the destination of a link.
export function consistentNumbers(d: Delivery, claim?: string) {
  // Compare values actually printed next to the cited metric with that turn's evidence.
  for (const p of d.paragraphs) {
    if (claim && !p.citations.some((c) => c.id === claim)) continue
    const rows = d.references.filter((r) => p.citations.some((c) => c.id === r.id))
    for (const [, metric, n] of p.text.matchAll(
      /\b(P|HR|RD|RR|aRD|aRR|OR) (?:= )?(-?\d+(?:\.\d+)?)/g,
    )) {
      if (!rows.some((r) => r.metric === metric && r.value?.[0] === Number(n))) return false
    }
    for (const [fraction] of p.text.matchAll(/\d+\/\d+/g)) {
      if (
        !rows.some(
          (r) =>
            r.groups?.counts.some((c) => c === fraction) ||
            (r.metric === 'count' && r.value?.some((c) => c === fraction)),
        )
      )
        return false
    }
  }
  return true
}
