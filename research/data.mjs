export const papers = {
  A: {
    name: '四药联合治疗 COVID-19',
    author: 'Gaitán-Duarte 等',
    info: '28 天全因死亡率',
    relation: '临床试验 NCT04359095 · 主要分析 633 人',
    note: '两版对照的研究人群、组别和死亡人数一致，报告的主要统计指标不同。',
    questions: [
      '四药联合治疗能显著降低 COVID-19 住院患者的 28 天死亡率吗？',
      '为什么两版的结论不同？',
      '两版死亡人数有变化吗？',
      '正式版的绝对风险差也显著吗？',
    ],
    versions: ['A1', 'A2', 'A3'],
  },
  B: {
    name: '穿心莲提取物与轻症 COVID-19',
    author: 'Wanaratna 等',
    info: '肺炎发生率',
    relation: 'medRxiv 关联正式版 DOI · 完成试验 57 人',
    note: '预印本因统计分析错误撤回。正式版的肺炎发生率差异未达到统计学显著性，不能推断已证明无效。',
    questions: [
      '穿心莲提取物组的肺炎发生率显著更低吗？',
      'P = 0.039 出自哪个版本？',
      '为什么撤回预印本？',
      '两版 CRP 指标变了吗？',
    ],
    versions: ['B1', 'B2', 'B3', 'B1C', 'B2C'],
  },
}
const med = 'https://www.medrxiv.org/content/10.1101/'
const t =
  'Efficacy and safety of Andrographis paniculata extract in patients with mild COVID-19: A randomized controlled trial'
const article = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8686571/'
const pre = '10.1101/2021.07.08.21259912'
export const sources = {
  'A.pre.v1': {
    title:
      'Effectiveness of Rosuvastatin plus Colchicine, Emtricitabine/Tenofovir and a combination of them in Hospitalized Patients with SARS Covid-19',
    name: '预印本 v1',
    venue: 'medRxiv',
    date: '2021.07.10',
    doi: '10.1101/2021.07.06.21260085',
    href: med + '2021.07.06.21260085v1.full.pdf#page=21',
  },
  'A.journal': {
    title:
      'Effectiveness of rosuvastatin plus colchicine, emtricitabine/tenofovir and combinations thereof in hospitalized patients with COVID-19: a pragmatic, open-label randomized trial',
    name: '正式版',
    venue: 'EClinicalMedicine',
    date: '2021.12.20',
    doi: '10.1016/j.eclinm.2021.101242',
    href: article,
  },
  'B.pre.v1': {
    title: t,
    name: '预印本 v1',
    venue: 'medRxiv',
    date: '2021.07.11',
    doi: pre,
    href: med + '2021.07.08.21259912v1.full.pdf#page=12',
    withdrawn: true,
  },
  'B.journal': {
    title: t,
    name: '正式版',
    venue: 'Archives of Internal Medicine Research',
    date: '2022',
    doi: '10.26502/aimr.0125',
    href: 'https://fortunepublish.com/articles/10.26502.aimr.0125.pdf#page=3',
  },
  'B.notice.v2': {
    title: t,
    name: '撤回声明',
    venue: 'medRxiv',
    date: 'v2',
    doi: pre,
    href: med + '2021.07.08.21259912v2',
  },
}
const brow = (version, crp = false) => ({
  version,
  loc: 'Table 2',
  detail:
    (version.includes('pre') ? 'PDF 第 12 页' : 'PDF 第 3 页 · 期刊第 425 页') +
    ' · ' +
    (crp ? 'CRP 行' : 'Pneumonia 行'),
  label: crp ? '第 5 天 CRP >10 mg/L' : '肺炎发生率',
  highlight: crp ? 1 : 0,
  cols: ['Outcomes', 'AP extract', 'Placebo', 'P'],
  rows: [
    ['Pneumonia', '0 / 29', '3 / 28', version.includes('pre') ? '0.039' : '0.112'],
    ['CRP >10 mg/L', '0 / 29', '5 / 28', '0.023'],
  ],
  other: crp ? (version.includes('pre') ? 'B2C' : 'B1C') : version.includes('pre') ? 'B2' : 'B1',
})
export const evidence = {
  A1: {
    version: 'A.pre.v1',
    loc: 'Table 2',
    detail: 'PDF 第 21 页 · 28-day mortality',
    label: '调整后风险差',
    cols: ['Treatment', 'Events', 'aRD (95% CI)'],
    rows: [
      ['Four drugs', '17 / 159', '−0.07 (−0.17, 0.04)'],
      ['Standard of care', '28 / 161', 'Reference'],
    ],
    highlight: 0,
    other: 'A2',
  },
  A2: {
    version: 'A.journal',
    loc: 'Figure 2B',
    detail: 'Results · 28-day mortality',
    label: '死亡风险比',
    quote: '28-day mortality was significantly lower than in the SOC group',
    excerpt: 'HR 0.53; 95% CI 0.29 to 0.96',
    other: 'A1',
  },
  A3: {
    version: 'A.journal',
    loc: 'Figure 3',
    detail: 'Results · absolute effect',
    label: '绝对风险差',
    quote: 'a trend towards a lower risk',
    excerpt: 'RD -0.08; 95% CI -0.2 to 0.05',
    other: 'A1',
  },
  B1: brow('B.pre.v1'),
  B2: brow('B.journal'),
  B1C: brow('B.pre.v1', true),
  B2C: brow('B.journal', true),
  B3: {
    version: 'B.notice.v2',
    loc: 'Disclaimer',
    detail: 'medRxiv · v2 · Withdrawal',
    label: '撤回原因',
    quote: 'The authors have withdrawn this manuscript',
    excerpt: 'an error of statistical analysis which could be misleading',
    other: 'B2',
  },
}
export const sourceFor = (id) => sources[evidence[id].version]
export const link = (id) =>
  sourceFor(id).href +
  (evidence[id].excerpt && id.startsWith('A')
    ? '#:~:text=' + encodeURIComponent(evidence[id].excerpt)
    : '')
const f = (id, measure, value, text) => ({
  id,
  measure,
  value,
  text,
  version: evidence[id].version,
})
const n = [
    [17, 159],
    [28, 161],
  ],
  b = [
    [0, 29],
    [3, 28],
  ]
export const facts = {
  pub_hr: f(
    'A2',
    'HR',
    [0.53, 0.29, 0.96],
    '正式版的生存分析显示，与标准治疗组相比，四药联合组的 28 天死亡风险显著降低（HR = 0.53，95% CI 0.29～0.96）。',
  ),
  pub_rd: f(
    'A3',
    'RD',
    [-0.08, -0.2, 0.05],
    '正式版的绝对风险差未达到统计学显著性（RD = −0.08，95% CI −0.20～0.05）。',
  ),
  pre_ard: f(
    'A1',
    'aRD',
    [-0.07, -0.17, 0.04],
    '预印本报告的调整后风险差 aRD = −0.07（95% CI −0.17～0.04），差异不显著。',
  ),
  pre_n: f(
    'A1',
    'death_28d_counts',
    n,
    '预印本中，四药联合组死亡 17/159 人，标准治疗组死亡 28/161 人。',
  ),
  pub_n: f(
    'A2',
    'death_28d_counts',
    n,
    '正式版中，四药联合组死亡 17/159 人，标准治疗组死亡 28/161 人。',
  ),
  pub_p: f(
    'B2',
    'pneumonia_p',
    0.112,
    '正式版报告肺炎发生率的组间差异未达到统计学显著性（P = 0.112）。',
  ),
  pre_p: f(
    'B1',
    'pneumonia_p',
    0.039,
    '已撤回的预印本曾报告 P = 0.039，按 0.05 阈值判断差异显著。',
  ),
  withdraw: f('B3', 'status', 'withdrawn', '作者因统计分析错误撤回了预印本，旧稿仅供追溯。'),
  old_crp: f('B1C', 'crp_day5_p', 0.023, '预印本第 5 天 CRP >10 mg/L 的组间比较 P = 0.023。'),
  new_crp: f(
    'B2C',
    'crp_day5_p',
    0.023,
    '正式版中，P = 0.023 对应第 5 天 CRP >10 mg/L 的组间比较。',
  ),
  old_cases: f(
    'B1',
    'pneumonia_counts',
    b,
    '预印本记录穿心莲组 0/29 人、安慰剂组 3/28 人发生肺炎。',
  ),
  new_cases: f(
    'B2',
    'pneumonia_counts',
    b,
    '正式版记录穿心莲组 0/29 人、安慰剂组 3/28 人发生肺炎。',
  ),
}
export const comparison = {
  A: [
    ['死亡人数', '17/159 对 28/161', '17/159 对 28/161', 'A1', 'A2', false],
    ['死亡率', '10.7% 对 17.4%', '10.7% 对 17.4%', 'A1', 'A2', false],
    ['主要统计指标', '调整后风险差（aRD）', '风险比（HR）', 'A1', 'A2', true],
    ['估计值', 'aRD = −0.07', 'HR = 0.53', 'A1', 'A2', true],
    ['95% 置信区间', '−0.17 ～ 0.04', '0.29 ～ 0.96', 'A1', 'A2', true],
    ['统计显著性', '未达到显著性', '达到显著性', 'A1', 'A2', true],
    ['绝对风险差分析', 'aRD = −0.07，区间含 0', 'RD = −0.08，区间含 0', 'A1', 'A3', true],
  ],
  B: [
    ['肺炎发生人数', '0/29 对 3/28', '0/29 对 3/28', 'B1', 'B2', false],
    ['肺炎发生率', '0% 对 10.7%', '0% 对 10.7%', 'B1', 'B2', false],
    ['肺炎发生率 P 值', 'P = 0.039', 'P = 0.112', 'B1', 'B2', true],
    ['统计显著性', '达到显著性', '未达到显著性', 'B1', 'B2', true],
    ['第 5 天 CRP 比较', 'P = 0.023', 'P = 0.023', 'B1C', 'B2C', false],
  ],
}
