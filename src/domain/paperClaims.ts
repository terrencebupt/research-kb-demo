import type { Anchor, PaperRecord } from './paper'

export type Metric = 'HR' | 'RR' | 'RD' | 'aRD' | 'aRR' | 'OR' | 'P'
export type Estimate = {
  metric: Metric
  unit?: string
  adjustment?: string
  value: number
  ci?: [number, number]
  anchor: Anchor
  quote: string
}
export type Outcome = {
  timeWindow?: string
  endpoint: string
  arm: string
  control: string
  counts: [string, string]
  estimates: Estimate[]
}
export type Results = {
  outcomes: Outcome[]
  withdrawal?: Anchor
  reason?: Anchor
  population?: string
}
const normalize = (s: string) =>
  s
    .replace(/[−–]/g, '-')
    .replace(/-\s*\n(?=[a-z])/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const name = (s: string) =>
  normalize(s)
    .replace(/\s*\+\s*/g, '+')
    .replace(/\/ /g, '/')
const ciPattern = /(-?\d*\.?\d+)\s*\(\s*(-?\d*\.?\d+)\s+(?:to|至)\s+(-?\d*\.?\d+)\s*\)/gi
const number = '(-?\\d*\\.?\\d+)'
const interval = new RegExp(
  '(a?RD|a?RR|HR|OR)\\]?\\s*[:=]?\\s*' +
    number +
    '[,; (]+95\\s*%\\s*CI[,: ]+' +
    number +
    '\\s*(?:to|,|至)\\s*' +
    number,
  'i',
)
function estimate(metric: Metric, match: string[], anchor: Anchor, quote: string): Estimate {
  return {
    metric,
    value: Number(match[0]),
    ci: [Number(match[1]), Number(match[2])],
    anchor,
    quote,
  }
}
function rateRow(a: Anchor, before: string): Outcome | undefined {
  const header = before.match(
    /\n([^\n]{1,70})\n\(n=(\d+)\)\n([^\n]{1,70})\n\(n=(\d+)\)\nRR \(95% CI\) p value\nPrimary outcome\s*$/i,
  )
  const values = a.excerpt
    .replace(/\s*·\s*/g, '.')
    .match(
      /^(\d+)[- ]day mortality (\d+) \([\d.]+%\) (\d+) \([\d.]+%\) ([\d.]+) \(([\d.]+)[–-]([\d.]+)\) ([\d.]+)$/i,
    )
  if (!header || !values || +values[2] > +header[2] || +values[3] > +header[4]) return
  return {
    endpoint: values[1] + '-day mortality',
    arm: header[1],
    control: header[3],
    counts: [values[2] + '/' + header[2], values[3] + '/' + header[4]],
    estimates: [
      estimate('RR', values.slice(4, 7), a, a.excerpt),
      { metric: 'P', value: +values[7], anchor: a, quote: a.excerpt },
    ],
  }
}
function pValueRow(a: Anchor, before: string): Outcome | undefined {
  const heads = normalize(before).match(
    /\bOutcomes\s+(.{1,60}?)\s+\(?n\s*=\s*(\d+)\)?\s+(.{1,60}?)\s+\(?n\s*=\s*(\d+)\)?\s+p[- ]?value\b/i,
  )
  if (!heads) return
  const label = /(.+?),\s*n\s*\(%\)\s*$/i
  const row = normalize(a.excerpt).match(
    /^(?:(.+?),\s*n\s*\(%\)\s*)?(\d+)\*?\s*\([\d.]+%?\)\s+(\d+)\*?\s*\([\d.]+%?\)\s+([01]\.\d+)$/i,
  )
  if (!row) return
  const endpoint = row[1] || before.trimEnd().split('\n').at(-1)?.match(label)?.[1]
  if (!endpoint || +row[2] > +heads[2] || +row[3] > +heads[4] || +row[4] > 1) return
  return {
    endpoint: endpoint.replace(/\*+/g, '').replace(/(\d)\s+mg/gi, '$1mg'),
    arm: heads[1],
    control: heads[3],
    counts: [row[2] + '/' + heads[2], row[3] + '/' + heads[4]],
    estimates: [
      {
        metric: 'P',
        value: Number(row[4]),
        anchor: a,
        quote: row[1] ? a.excerpt : before.trimEnd().split('\n').at(-1) + ' ' + a.excerpt,
      },
    ],
  }
}
function riskRow(a: Anchor, before: string, after: string): Outcome | undefined {
  const header = normalize(before)
  if (!/adjusted relative risk.*95% CI.*adjusted risk difference.*95% CI/i.test(header)) return
  const endpoint = a.section.match(/^(\d+)[- ]day mortality\b/i)
  const row = normalize(a.excerpt).match(/^(.+?)\s+(\d+\/\d+)\s*\([\d.]+\)/)
  const control = after
    .split(/\(N\s*=/i)[0]
    .match(/^(Standard of Care|Placebo|Control|SOC)\s+(\d+\/\d+)/im)
  const values = [...normalize(a.excerpt).matchAll(ciPattern)]
  if (!endpoint || !row || !control || values.length !== 2) return
  return {
    endpoint: endpoint[1] + '-day mortality',
    arm: name(row[1]),
    control: control[1],
    counts: [row[2], control[2]],
    estimates: [
      estimate('aRD', values[1].slice(1), a, a.excerpt),
      estimate('aRR', values[0].slice(1), a, a.excerpt),
    ],
  }
}
function narrative(a: Anchor, context: string): Outcome | undefined {
  const sentence = normalize(context)
  const groups = sentence.match(
    /(\d+)[- ]day mortality (?:was |is )?[^.;]{0,65}?\bin the ([\w+ /-]+?) group (?:than in|versus|vs\.?) the ([\w+ /-]+?) group,?\s*[^;]{0,32}?\((\d+\/\d+)\)\s*(?:vs\.?|versus)\s*[^;]{0,20}?\((\d+\/\d+)\)/i,
  )
  if (!groups) return
  const tail = sentence.slice(groups.index! + groups[0].length)
  const hit = tail.match(interval)
  if (!hit || hit.index! > 35 || !a.excerpt.includes(hit[1])) return
  const origin = sentence.indexOf(normalize(a.excerpt))
  const offset = sentence.length - tail.length + hit.index!
  if (origin < 0 || offset < origin || offset >= origin + normalize(a.excerpt).length) return
  const metric = hit[1].toUpperCase().replace(/^A/, 'a') as Metric
  return {
    endpoint: groups[1] + '-day mortality',
    arm: name(groups[2]),
    control: groups[3],
    counts: [groups[4], groups[5]],
    estimates: [
      estimate(
        metric,
        hit.slice(2),
        a,
        normalize(context.slice(context.indexOf(a.excerpt))).split(').')[0] + ')',
      ),
    ],
  }
}
export function rowStatus(p: PaperRecord, a: Anchor) {
  return p.rowChecks?.find(
    (r) => r.page === a.page && r.start === a.start && r.excerpt === a.excerpt,
  )
}
export function extractResults(p: PaperRecord, text: string): Results {
  if (p.rowChecks?.length)
    p = {
      ...p,
      anchors: p.anchors.filter((a) => {
        const review = rowStatus(p, a)
        return !review || review.action === 'restore'
      }),
    }
  const pages = text.split('\n\n')
  const front = normalize(pages.slice(0, 3).join('\n'))
  const population = front.match(
    /\b(\d+)\s*(?:\([\d.]+%\)\s*)?(?:were )?included in the analysis\b/i,
  )?.[1]
  const outcomes: Outcome[] = []
  const withdrawal = p.anchors.find(
    (a) => a.locator === '撤回标记' && !/statistical analysis/i.test(a.excerpt),
  )
  const reason = p.anchors.find(
    (a) => a.locator === '撤回标记' && /statistical analysis/i.test(a.excerpt),
  )
  if (p.fields.kind === '撤回声明' || p.fields.kind === '更正声明')
    return { outcomes, withdrawal, reason }
  for (const a of p.anchors) {
    const page = pages[a.page - 1]
    if (!page || page.slice(a.start, a.end) !== a.excerpt) continue
    const before = page.slice(Math.max(0, a.start - 1400), a.start)
    const after = page.slice(a.end, a.end + 560)
    const table = before.slice(
      Math.max(0, before.toLowerCase().lastIndexOf(a.locator.toLowerCase())),
    )
    const result =
      a.statistic === 'RR/P'
        ? rateRow(a, before)
        : a.locator && a.statistic === 'P'
          ? pValueRow(a, table)
          : a.locator && a.statistic === '事件数/总数'
            ? riskRow(a, table, after)
            : /^(?:HR|OR|a?RD|a?RR)$/i.test(a.statistic)
              ? narrative(a, before.slice(-330) + a.excerpt + after.slice(0, 100))
              : undefined
    if (result) outcomes.push(result)
  }
  // A secondary absolute effect can be on another page. Bind only within the same
  // primary outcome subsection, with both arms and both event counts repeated.
  for (const o of outcomes.filter((r) => r.estimates[0].metric === 'HR')) {
    for (const a of p.anchors.filter((x) => x.statistic === 'RD')) {
      const page = pages[a.page - 1]
      if (!page || page.slice(a.start, a.end) !== a.excerpt) continue
      const lead = normalize(page.slice(0, a.start))
      const start = lead.toLowerCase().lastIndexOf('primary outcome')
      if (start < 0) continue
      const block = lead.slice(start)
      const arms = block.match(/absolute effect between the (.+?) and (.+?) groups/i)
      if (
        !arms ||
        name(arms[1]) !== o.control ||
        name(arms[2]) !== o.arm ||
        !block.includes(o.endpoint) ||
        !o.counts.every((c) => block.includes(c.replace('/', ' out of '))) ||
        /secondary outcome|subgroup/i.test(block)
      )
        continue
      const quote = normalize(page.slice(a.start, a.end + 90)).split(').')[0] + ')'
      const hit = quote.match(interval)
      if (hit?.[1] === 'RD') {
        // Two-column PDFs often wrap immediately after the metric abbreviation.
        const numberLine = p.anchors.find(
          (line) =>
            line.page === a.page &&
            line.start === a.end + 1 &&
            normalize(line.excerpt).startsWith(hit[2]) &&
            /95\s*%\s*CI/i.test(line.excerpt),
        )
        o.estimates.push(estimate('RD', hit.slice(2), numberLine ?? a, quote))
        break
      }
    }
  }
  const sizes = new Set(
    outcomes
      .map((o) => {
        // A column heading such as Placebo (n=28) is an arm denominator,
        // not an analysis population. Accept only an unambiguous table total.
        const section = o.estimates[0].anchor.section
        const sizes = [...section.matchAll(/\([Nn]\s*=\s*(\d+)\)/g)]
        if (sizes.length !== 1 || !sizes[0][0].startsWith('(N')) return
        const total = Number(sizes[0][1])
        if (total >= o.counts.reduce((sum, c) => sum + Number(c.split('/')[1]), 0))
          return sizes[0][1]
      })
      .filter(Boolean),
  )
  return {
    outcomes,
    withdrawal,
    reason,
    population: population ?? (sizes.size === 1 ? [...sizes][0] : undefined),
  }
}
export function significant(e: Estimate) {
  if (e.metric === 'P') return e.value >= 0 && e.value <= 1 ? e.value < 0.05 : undefined
  const limit = e.metric.endsWith('RD') ? 0 : 1
  if (
    !e.ci ||
    ![...e.ci, e.value].every(Number.isFinite) ||
    (limit === 0 && (e.ci[0] < -1 || e.ci[1] > 1)) ||
    e.ci[0] > e.value ||
    e.ci[1] < e.value ||
    (limit === 1 && e.ci[0] < 0)
  )
    return undefined
  return e.ci[0] > limit || e.ci[1] < limit
}
export function describe(e: Estimate) {
  return e.metric + ' ' + e.value + (e.ci ? '（95% CI ' + e.ci[0] + ' 至 ' + e.ci[1] + '）' : '')
}
