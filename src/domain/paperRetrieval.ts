import type { PaperAnswer, Question, Shelf, paperWorks } from './paperQA'
import type { Edition } from './paperLinks'
import type { Anchor } from './paper'
import type { Outcome, Estimate } from './paperClaims'
import {
  Retrieval,
  contextEntry,
  safeText,
  difference,
  type Fields,
  type Occurrence,
} from './retrievalTrace'

type Work = ReturnType<typeof paperWorks>[number]
const version = (e: Edition) => e.id + '@' + e.n
export class PaperRetrieval extends Retrieval {
  private raw: Occurrence[] = []
  private order: Occurrence[] = []
  private studies: string[] = []
  private study?: string
  private intent: Fields = {}
  private reasons = new Map<string, string>()
  private selected: Occurrence[] = []
  private governance: Fields = {}
  constructor(
    private result: PaperAnswer,
    private q: Question,
    s: Shelf,
  ) {
    super(result, '科研')
    this.step(1, {
      原问: safeText(q.question),
      库: q.library,
      资料修订: s.revision,
      范围: '当前可检索的已发布稿件',
      权限过滤: '取当前可见的有效稿件，未授权原件不记录标题或正文',
      可见稿件: s.editions.map(version),
    })
  }
  plan(query: string, fields: Fields) {
    this.intent = {
      上轮研究: this.q.previous?.work,
      上轮终点: this.q.previous?.endpoint,
      指定研究: this.q.work,
      ...fields,
    }
    this.step(2, this.intent)
    this.step(3, {
      实际查询: safeText(query),
      通道: '研究规则匹配 → 已提取结局行',
      改写: '未启用语义改写，仅规范化并去除排除项',
      向量: '未启用，使用结构化证据',
      索引: '库修订 r' + this.result.revision,
      上限: '全量研究，无 Top K',
      阈值: '自动选择要求唯一最高分且大于 0，另有指定、继承与单研究规则',
    })
  }
  rank(ranked: { w: Work; n: number }[]) {
    this.studies = ranked.map(
      ({ w, n }, i) =>
        i + 1 + ' · ' + w.id + ' · 匹配分 ' + n + ' · ' + w.editions.map(version).join('、'),
    )
  }
  private item(e: Edition, a: Anchor, metric: string, o?: Outcome, via = '已提取结局行') {
    return this.add(
      {
        library: this.q.library,
        study: this.study,
        item: e.id,
        v: e.n,
        page: a.page,
        index: e.anchors.indexOf(a),
        anchorStart: a.start,
        extraction: e.extractionId,
        fingerprint: e.fingerprint,
        edition: e.fields.kind,
        metric,
        endpoint: o?.endpoint,
        arm: o?.arm,
        window: o?.timeWindow,
      },
      via,
    )
  }
  expand(w: Work) {
    this.study = w.id
    this.intent.实际研究 = w.id
    for (const e of w.editions) {
      for (const o of e.results?.outcomes ?? [])
        for (const v of o.estimates) {
          const hit = this.item(e, v.anchor, v.metric, o)
          this.evidence[hit.id].statistic =
            String(v.value) + (v.unit ?? '') + (v.ci ? ' [' + v.ci.join(', ') + ']' : '')
          this.raw.push(hit)
        }
      const a = e.results?.reason ?? e.results?.withdrawal
      if (a) this.raw.push(this.item(e, a, '撤回', undefined, '撤回依据'))
    }
    this.recall()
  }
  private recall() {
    this.step(
      4,
      {
        研究排名: this.studies,
        展开研究: this.study ?? '未选定',
        研究总数: this.studies.length,
        行数: this.raw.length,
        边界: '仅展开选定研究的已提取指标及撤回依据，行无独立分数',
      },
      this.raw,
      { difference: this.raw.length ? '研究命中与证据行分层记录' : '未展开任何证据行' },
    )
  }
  align(all: Edition[], docs: Edition[], notices: Edition[], fields: Fields) {
    const editions = [...docs, ...notices]
    const from = (e: Edition) => this.raw.filter((x) => this.evidence[x.id].item === e.id)
    this.order = editions.flatMap(from)
    const excluded = difference(this.raw, this.order, '未进入本次稿别窗口或上轮原件锁定')
    this.step(
      5,
      {
        去重: '未启用，保留各文件修订',
        重排: '未启用 Rerank，按稿件角色和日期排列',
        原次序: all.map(version),
        稿件次序: editions.map(version),
      },
      this.order,
      { excluded, difference: '稿件窗口排除 ' + excluded.length + ' 条' },
    )
    this.governance = {
      稿件角色: all.map(
        (e) => version(e) + ' · ' + e.fields.kind + (e.results?.withdrawal ? ' · 已撤回' : ''),
      ),
      ...fields,
    }
  }
  govern(fields: Fields = {}) {
    this.step(6, { ...this.governance, ...fields }, this.order, {
      difference: this.result.decision?.status ?? '未采用跨版裁定',
    })
  }
  excludeMetric(e: Edition, o: Outcome, v: Estimate, reason: string) {
    this.reasons.set(this.item(e, v.anchor, v.metric, o).id, reason)
  }
  reject(e: Edition, o: Outcome, reason: string) {
    for (const v of o.estimates) this.reasons.set(this.item(e, v.anchor, v.metric, o).id, reason)
  }
  accept(e: Edition, a: Anchor, metric: string, claim: string, o?: Outcome) {
    const x = this.item(e, a, metric, o)
    const raw = this.raw.find((y) => y.id === x.id)
    this.selected.push({
      ...x,
      claim,
      via: raw?.via ?? (metric === 'count' ? '按计数补取原表锚点' : '补入原件依据'),
      reason: raw ? '符合本轮指标和稿别' : '按规则补入',
    })
  }
  finish(message: string) {
    if (this.nodes.length < 2) {
      this.step(2, { 决定: safeText(message), 上轮研究: this.q.previous?.work })
      this.skip('问题或资料范围未满足检索条件')
      return
    }
    Object.assign(this.intent, {
      终点: this.result.scope?.endpoint,
      指标: this.result.scope?.metric,
      稿别: this.result.basis?.range,
      继承: !!this.result.basis?.inherited,
      决定: this.result.facts.length ? '按证据回答' : safeText(message),
    })
    if (this.nodes.length === 3) this.recall()
    if (this.nodes.length === 4) {
      this.skip('未确定可用研究或版本，未继续选证')
      return
    }
    if (this.nodes.length === 5) this.govern()
    const excluded = difference(this.order, this.selected, '未满足本轮指标或选证规则').map((x) => ({
      ...x,
      reason:
        this.reasons.get(x.id) ??
        (this.selected.length
          ? this.evidence[x.id].metric === '撤回'
            ? '已选择独立撤回声明或本题无需提示撤回'
            : x.reason
          : safeText(message)),
    }))
    this.step(
      7,
      {
        规则: this.result.basis?.range,
        纠错: !!this.result.basis?.correction,
        结果: this.selected.length ? '逐项绑定观点' : safeText(message),
      },
      this.selected,
      {
        excluded,
        difference:
          '排除 ' +
          excluded.length +
          ' 条，补入 ' +
          this.selected.filter((x) => !this.raw.some((y) => x.id === y.id)).length +
          ' 条',
      },
    )
    const delivered = this.result.facts.map((f, i) => ({
      ...contextEntry(this.selected[i], f.source.quote, f.id),
      fact: safeText(f.text),
    }))
    this.step(
      8,
      {
        用途: '规则回答证据包，模型调用另计',
        预算: '全部保留，不做 Token 截断',
        字符数: delivered.reduce((n, x) => n + x.length!, 0),
      },
      delivered,
      { difference: '未截断，按实际观点顺序传递' },
    )
  }
}
