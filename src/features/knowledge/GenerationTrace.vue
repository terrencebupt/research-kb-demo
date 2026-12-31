<script setup lang="ts">
import { computed } from 'vue'
import type { Snapshot, Fields } from '../../domain/retrievalTrace'
const props = defineProps<{ snapshot: Snapshot }>()
const g = computed(() => props.snapshot.generation)
const grade = computed(() => g.value?.grade)
const labels = {
  9: '指令与请求',
  10: '模型或规则输出',
  11: '校验与后处理',
  12: '引用绑定',
  13: '评分与复核',
}
const numbers = [9, 10, 11, 12, 13] as const
function display(v: Fields[string]) {
  return Array.isArray(v) ? v.join('、') || '无' : typeof v === 'boolean' ? (v ? '是' : '否') : v
}
function evidence(ids: string[]) {
  return [...new Set(ids)].map((id) => {
    const e = props.snapshot.evidence[id]
    return e
      ? [
          e.edition || e.item,
          'v' + e.v,
          '第 ' + e.page + ' 页',
          e.endpoint,
          e.metric,
          e.anchorStart === undefined ? '切片 ' + (e.index + 1) : '行起点 ' + e.anchorStart,
        ]
          .filter(Boolean)
          .join(' · ')
      : id
  })
}
</script>
<template>
  <section v-if="g" class="gen">
    <p v-if="snapshot.truncated" role="alert">{{ snapshot.truncated }}</p>
    <p>
      第 {{ snapshot.attempt }} 次尝试 · {{ snapshot.policy
      }}<span v-if="snapshot.retryOf"> · 上次尝试 {{ snapshot.retryOf }}</span>
    </p>
    <p v-if="snapshot.original">本次只核对冻结交付。原执行 {{ snapshot.original }}</p>
    <div class="verdict" v-if="g.nodes[13]?.state !== '跳过'">
      <b>评分执行 · {{ g.nodes[13]?.state }}</b>
      <b :class="{ fail: grade?.result === '未通过' }"
        >样本原判 · {{ grade?.result ?? '待评审' }}</b
      >
      <span>诊断依据 · {{ grade?.confidence ?? '不可判定' }}</span>
    </div>
    <div v-if="grade">
      <strong>{{ grade.version }}</strong> · 按必需证据统计，未判不计入分母
      <div class="metrics">
        <div v-for="m in grade.metrics" :key="m.name">
          <span>{{ m.name }}</span><b>{{ m.total ? m.hit + ' / ' + m.total : '—' }}</b>
          <small>{{
            m.unknown ? '未判 ' + m.unknown : m.total ? '已判 ' + m.total : '无适用项'
          }}</small>
        </div>
      </div>
      <p v-if="grade.supplement" class="notice">
        {{ grade.supplement.claim }} 未列入 {{ grade.standard }} 冻结标注。{{
          grade.supplement.revision
        }}
        独立复核将其认定为可选补充，复核后 {{ grade.supplement.correct }} /
        {{ grade.supplement.cited }}，原判不变。
      </p>
      <p v-for="r in g.reviews" :key="r.at">
        人工复核 · {{ r.by }} · {{ new Date(r.at).toLocaleString() }} ·
        {{ r.pass ? '通过' : '未通过' }} · {{ r.note }}
      </p>
    </div>
    <template v-for="n in numbers" :key="n">
      <details v-if="g.nodes[n]">
        <summary>
          <strong>N{{ String(n).padStart(2, '0') }}　{{ labels[n] }}</strong> ·
          {{ g.nodes[n]?.state
          }}<span v-if="g.nodes[n]?.ms !== undefined"> · {{ g.nodes[n]?.ms }} ms</span>
        </summary>
        <p v-if="g.nodes[n]?.reason" class="notice">{{ g.nodes[n]?.reason }}</p>
        <dl>
          <template v-for="(value, key) in g.nodes[n]?.fields" :key="key">
            <template v-if="value !== undefined"
              ><dt>{{ key }}</dt>
              <dd>{{ display(value) }}</dd></template
            >
          </template>
        </dl>
        <details v-if="n === 10 && g.raw">
          <summary>{{ g.composition ? '模型草稿（脱敏）' : '规则原稿' }}</summary>
          <p>{{ g.raw }}</p>
        </details>
        <details v-if="n === 10 && g.composition?.baseline">
          <summary>规则基线</summary>
          <p>{{ g.composition.baseline }}</p>
        </details>
        <details v-if="n === 11 && g.final">
          <summary>实际交付全文</summary>
          <p>{{ g.final }}</p>
        </details>
        <template v-if="n === 12">
          <article v-for="b in g.bindings" :key="b.claim">
            <strong>{{ b.claim }}　{{ b.statement }}</strong>
            <div v-if="b.paragraphs?.length">正文位置 · {{ b.paragraphs.join('、') }}</div>
            <p v-if="b.error" class="fail">{{ b.error }}</p>
            <dl>
              <dt>预期</dt>
              <dd>{{ b.expected }}</dd>
              <dt>声明</dt>
              <dd>{{ b.declared }}</dd>
              <template v-if="b.attached"
                ><dt>绑定原件</dt>
                <dd>{{ b.attached }}</dd></template
              >
              <dt>实际落点</dt>
              <dd>{{ b.actual }}</dd>
            </dl>
            <details v-if="b.ids.length || b.target">
              <summary>证据编号与地址</summary>
              <p>{{ b.target }}</p>
              <div v-for="id in b.ids" :key="id">{{ id }}</div>
            </details>
          </article>
        </template>
        <template v-if="n === 13">
          <details v-for="(x, i) in grade?.assertions" :key="i" class="assertion">
            <summary :class="{ fail: x.verdict === '未通过' }">
              {{ x.name }} · {{ x.verdict }} · {{ x.expected }}
            </summary>
            <p>{{ x.standard }} · {{ x.condition }} · 分母贡献 {{ x.denominator }}</p>
            <p>实际 · {{ x.actual }}</p>
            <div v-for="id in evidence(x.ids)" :key="id">{{ id }}</div>
          </details>
        </template>
        <small v-if="g.nodes[n]?.started"
          >上游 N{{ String(n - 1).padStart(2, '0') }} ·
          {{ new Date(g.nodes[n]!.started!).toISOString() }} 至
          {{ new Date(g.nodes[n]!.ended!).toISOString() }}</small
        >
      </details>
    </template>
  </section>
  <p v-else>未采集生成与评分快照，不能用当前规则补写历史。</p>
</template>
<style scoped>
.gen {
  min-width: 0;
  overflow-wrap: anywhere;
  line-height: 1.75;
}
.verdict,
.metrics {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin: 8px 0;
}
.verdict {
  gap: 8px 18px;
}
.metrics > div {
  flex: 1 1 100px;
  display: grid;
  padding: 8px 10px;
  background: var(--surface, #fff);
  border-radius: 6px;
}
.metrics b {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}
details {
  border-top: 1px solid var(--line, #dde3ea);
  padding: 5px 0;
}
summary {
  cursor: pointer;
  padding: 5px 0;
}
p,
dd {
  white-space: pre-wrap;
  margin: 4px 0;
  min-width: 0;
}
dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 12px;
  margin: 6px 0;
}
dt {
  font-weight: 600;
}
dd {
  margin: 0;
}
article,
.assertion,
.notice {
  padding: 8px 12px;
  border-radius: 6px;
  margin: 6px 0;
  background: var(--surface, #fff);
}
.fail {
  color: #b1392c;
}
.notice {
  border-left: 3px solid #ca852b;
}
</style>
