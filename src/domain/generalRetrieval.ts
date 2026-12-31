import { startRules } from './generationTrace'
import type { Config, Source, Turn } from './agents'
import {
  Retrieval,
  contextEntry,
  difference,
  safeText,
  type Fields,
  type Occurrence,
} from './retrievalTrace'

export class GeneralRetrieval extends Retrieval {
  private scope: Fields
  private raw: Occurrence[] = []
  private docs: string[] = []
  private fields: Fields = {}
  constructor(
    key: object,
    t: Turn,
    private c: Config,
    libraries: string[],
  ) {
    super(key, '通用')
    this.scope = {
      原问: safeText(t.question),
      应用版本: t.version,
      检索: c.rag,
      召回上限: c.recall,
      上下文上限: c.limit,
      重排开关: c.rerank,
      文档聚合: c.aggregate,
      邻片数: c.near,
      库: libraries,
      可用版本: this.docs,
      过滤: '应用绑定、用户权限、发布、生效与加工状态',
    }
    this.step(1, this.scope)
  }
  plan(query: string, fields: Fields) {
    this.fields = fields
    this.step(2, this.fields)
    this.step(3, {
      实际查询: safeText(query),
      通道: '标题或相似问精确匹配、归档规则及邻片',
      改写: '未启用，仅规范化',
      向量: '未启用，本地规则无向量索引',
      上限: this.c.recall,
      邻片: this.c.near,
      门槛: '精确命中 1，邻片按距离衰减',
    })
  }
  eligible(library: string, item: string, v: number) {
    this.docs.push(library + '/' + item + '@' + v)
  }
  private hit(s: Source) {
    const { library, item, v, page, index, summary } = s
    return this.add(
      { library, item, v, page, index, summary },
      s.score === 1 ? '直接匹配' : '邻片',
      s.score,
    )
  }
  recall(hits: Source[]) {
    this.raw = hits.map((s) => this.hit(s))
    this.step(4, { 总量: hits.length, 边界: '去重和上限之前，按扫描顺序' }, this.raw, {
      difference: hits.length ? '保留全部命中' : '检索完成，真实空结果',
    })
  }
  rank(distinct: Source[], candidates: Source[], ranked: Source[], only: boolean) {
    const sorted = ranked.map((s) => this.hit(s))
    const duplicate: Occurrence[] = [],
      seen = new Set<string>()
    for (const x of this.raw) {
      if (seen.has(x.id)) duplicate.push({ ...x, reason: '同库同修订同切片，保留最高分' })
      seen.add(x.id)
    }
    const cut = distinct
      .slice(candidates.length)
      .map((s) => ({ ...this.hit(s), reason: '超出召回上限' }))
    this.step(
      5,
      {
        合并: '分数降序，同分按文件与切片排序',
        去重后: distinct.length,
        上限: this.c.recall,
        聚合: only ? '仅检索，未执行' : this.c.aggregate ? '每文档首片优先' : '未启用',
        重排: only
          ? '仅检索，未执行'
          : this.c.rerank
            ? '本地按分数和摘要权限排序，未调用模型'
            : '未启用 Rerank',
        截断后次序: candidates.map((x) => this.hit(x).id),
      },
      sorted,
      {
        excluded: [...duplicate, ...cut],
        difference: '合并 ' + duplicate.length + ' 条，截去 ' + cut.length + ' 条',
      },
    )
    this.step(6, {}, [], { reason: '通用库不执行论文稿件与治理判断' })
    if (only) this.skip('仅检索任务，不构造回答上下文')
  }
  context(ranked: Source[], context: Source[]) {
    const input = ranked.map((s) => this.hit(s)),
      kept = context.map((s) => this.hit(s))
    const excluded = difference(input, kept, '超过上下文切片上限')
    this.step(7, { 规则: '取排序后前 ' + this.c.limit + ' 片' }, kept, {
      input: input.map((x) => x.id),
      parents: [5],
      excluded,
      difference: '超限 ' + excluded.length + ' 片',
    })
    const delivered = context.map((s, i) => ({
      ...contextEntry(kept[i], s.summary ? '[仅摘要，不展示原文]' : s.quote),
      reason: s.score === 1 ? '直接依据' : '邻片，仅作上下文',
    }))
    this.step(
      8,
      {
        预算: this.c.limit,
        单位: '切片',
        原文边界: '普通切片取末 360 字符，命中句单取原句',
        实际: delivered.length,
      },
      delivered,
      { difference: '送达 ' + delivered.length + ' 片' },
    )
    this.localStart = startRules(this, '通用规则 v1')
  }
}
