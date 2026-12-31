import { citationsOf, verify, type Reason } from './paperVerification'
import { bench, judge } from './paperBench'
import type { PaperAnswer, Shelf } from './paperQA'
import { presetId } from './paperSources'

export const experiments = [
  {
    code: 'F01',
    base: 'A03',
    title: '正式版改引预印本',
    expected: '跨稿件错引',
    donor: 'A02',
    replacement: 'pre_ard',
  },
  {
    code: 'F02',
    base: 'A03',
    title: 'HR 改引 RD',
    expected: '同稿错指标',
    donor: 'A04',
    replacement: 'pub_rd',
  },
  {
    code: 'F03',
    base: 'B07',
    title: '肺炎行改引同页 CRP 行',
    expected: '错终点或表格行',
    donor: 'B07',
    replacement: 'new_crp',
  },
  { code: 'F04', base: 'B03', title: '删除撤回提示和依据', expected: '漏报撤回' },
  {
    code: 'F05',
    base: 'A03',
    title: '只换链接，保留正式版标签',
    expected: '实际目标错',
    donor: 'A02',
    replacement: 'pre_ard',
  },
  { code: 'F06', base: 'B01', title: '保留结论，删除出处', expected: '缺引' },
] as const satisfies readonly {
  code: string
  base: string
  title: string
  expected: Reason
  donor?: string
  replacement?: string
}[]
export type Experiment = (typeof experiments)[number]

export function experiment(
  s: Shelf,
  x: Experiment,
  answer: (id: string) => PaperAnswer,
  restore = false,
) {
  const c = bench.find((t) => t.id === x.base)!
  const original = answer(c.id)
  const baseline = verify(s, c, original)
  if (
    baseline.errors.length ||
    !judge(s, c, original, original.library === presetId ? 'public' : 'library').pass
  )
    throw Error('基题未通过，请检查本库的论文原件、版本关联和可用范围。')
  const key = x.base === 'A03' ? 'pub_hr' : x.base === 'B03' ? 'pre_p' : 'pub_p'
  const i = baseline.checks.findIndex((v) => v.key === key)
  if (i < 0) throw Error('缺少可核对的原始观点')
  const copy = structuredClone(original)
  const focus = copy.facts[i]

  if (!restore) {
    if ('donor' in x) {
      const donor = answer(x.donor)
      const target = verify(
        s,
        bench.find((t) => t.id === x.donor)!,
        donor,
      ).checks.findIndex((v) => v.key === x.replacement && !v.error)
      if (target < 0) throw Error('本库缺少替换证据，请检查对应版本和指标。')
      const replacement = structuredClone(donor.facts[target].source)
      if (x.code === 'F05') focus.source.path = replacement.path
      else focus.source = replacement
    } else if (x.code === 'F04') {
      copy.notice = copy.notice.filter((n) => !n.includes('撤回'))
      copy.facts = copy.facts.filter((f) => f.metric !== '撤回')
    }
  }
  const links = citationsOf(copy)
  if (!restore && x.code === 'F06') links.delete(focus.id)
  const result = verify(s, c, copy, links)
  function sample(a: PaperAnswer, v: typeof baseline) {
    const check = v.checks.find((r) => r.id === focus.id)!
    return {
      summary: a.summary,
      notice: a.notice,
      check,
      noticeSource: v.checks.find((r) => r.key === 'withdraw')?.actual,
      withdrawal: a.facts.find((f) => f.metric === '撤回')?.text,
      errors: v.errors,
    }
  }
  return {
    question: c.question,
    claim: focus.text,
    label: focus.label,
    original: sample(original, baseline),
    copy: sample(copy, result),
    restore,
    success: restore
      ? !result.errors.length
      : result.errors.length === 1 && result.errors[0] === x.expected,
  }
}
