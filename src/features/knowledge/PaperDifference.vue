<script setup lang="ts">
import { computed } from 'vue'
import { LocateFixed } from 'lucide-vue-next'
import type { Finding } from '../../application/paperConflicts'
import { describe, significant, type Estimate } from '../../domain/paperClaims'
import type { Edition } from '../../domain/paperLinks'
import type { Anchor } from '../../domain/paper'
const props = defineProps<{ finding: Finding; base: string; review?: boolean }>()
function url(e: Edition, a?: Anchor) {
  const path = props.base + '/' + e.id + '/preview?v=' + e.n
  return a
    ? path +
        '&page=' +
        a.page +
        '&anchor=' +
        a.start +
        '&extraction=' +
        e.extractionId +
        (e.fingerprint ? '&fingerprint=' + e.fingerprint : '')
    : path
}
function label(e: Estimate) {
  const test = significant(e)
  return test === undefined ? '区间待核验' : test ? '达到显著' : '未达显著'
}
const columns = computed(() =>
  props.finding.papers.map((e, i) => ({
    e,
    rows: props.finding.tableRows?.[i],
    outcome: i ? props.finding.right : props.finding.left,
  })),
)
const endpoint = computed(() =>
  props.finding.endpoint
    .replace(/^(\d+)-day mortality$/i, '$1 天死亡率')
    .replace(/^pneumonia$/i, '肺炎发生率'),
)
</script>
<template>
  <div class="difference">
    <div class="fields">
      <strong>{{ endpoint }}</strong><span
        class="tag"
        :class="{
          alert: finding.restricted || ['方向反转', '显著性变化'].includes(finding.category),
        }"
        >{{ finding.category }}</span
      >
      <span v-if="!review" class="caption push">{{ finding.status }}</span>
    </div>
    <p>{{ finding.reason }}</p>
    <div class="columns" :class="{ single: columns.length === 1 }">
      <article v-for="{ e, outcome, rows } in columns" :key="e.id">
        <div class="fields">
          <strong>{{ e.fields.kind }}</strong>{{ e.date || e.fields.year }}
          <RouterLink class="cut" :to="url(e)">{{ e.name }} · 文件 v{{ e.n }}</RouterLink>
        </div>
        <p v-if="e.results?.withdrawal" class="danger">此稿含撤回标记，仅供追溯</p>
        <template v-if="outcome">
          <p v-if="review" class="caption">
            观察时间窗　{{
              outcome.timeWindow ||
              (outcome.endpoint.match(/^(\d+)[- ]day/i)?.[1]
                ? outcome.endpoint.split(/[- ]/)[0] + ' 天'
                : '未记录')
            }}<br />事件数 / 组内人数
          </p>
          <p class="caption">
            <span v-if="e.results?.population">分析人群 {{ e.results.population }} 人 · </span>
            {{ outcome.arm }}（{{ outcome.counts[0] }}） 对照 {{ outcome.control }}（{{
              outcome.counts[1]
            }}）
          </p>
          <div v-for="v in outcome.estimates" :key="v.metric" class="estimate">
            <div class="fields">
              <strong>{{ describe(v) }}</strong><span :class="significant(v) ? 'sig' : 'caption'">{{
                label(v)
              }}</span>
            </div>
            <RouterLink :to="url(e, v.anchor)"
              ><LocateFixed :size="13" /> 第 {{ v.anchor.page }} 页 ·
              {{ v.anchor.locator || v.anchor.section || '原文' }} · 核验原行</RouterLink
            >
            <details>
              <summary>原文片段</summary>
              <p>{{ v.quote }}</p>
            </details>
          </div>
        </template>
        <template v-else-if="rows?.length">
          <p v-if="review" class="caption">仅核对表头与分母，不能据此推断结论反转。</p>
          <p class="caption">定位到的表头 · {{ rows[0].estimates[0].anchor.section }}</p>
          <div v-for="row in rows" :key="row.endpoint + row.arm" class="estimate">
            <strong>{{ row.endpoint }}</strong>
            <p>{{ row.arm }} {{ row.counts[0] }} · {{ row.control }} {{ row.counts[1] }}</p>
            <RouterLink :to="url(e, row.estimates[0].anchor)">
              <LocateFixed :size="13" />第 {{ row.estimates[0].anchor.page }} 页 ·
              {{ row.estimates[0].anchor.locator }} · {{ describe(row.estimates[0]) }}
            </RouterLink>
          </div>
        </template>
        <template v-else-if="e.results?.withdrawal">
          <RouterLink :to="url(e, e.results.withdrawal)"
            >第 {{ e.results.withdrawal.page }} 页 · {{ e.results.withdrawal.excerpt }}</RouterLink
          >
          <RouterLink v-if="e.results.reason" :to="url(e, e.results.reason)"
            >核验原因 · {{ e.results.reason.excerpt }}</RouterLink
          >
        </template>
        <p v-else class="caption">{{ e.fields.title }}</p>
      </article>
    </div>
    <div class="fields caption">
      <strong :class="{ danger: finding.restricted }">{{ finding.effect }}</strong>
      <span v-if="finding.left" class="push">判定依据为 P &lt; 0.05 或 95% CI 不包含无效值</span>
    </div>
  </div>
</template>
<style scoped>
.difference {
  display: grid;
  gap: 10px;
  min-width: 0;
  line-height: 1.6;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.difference + .difference {
  border-top: 1px solid var(--line);
  padding-top: 18px;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.columns.single {
  grid-template-columns: minmax(0, 1fr);
}
article {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 15px 16px;
  border-radius: 10px;
  background: var(--soft);
  font-size: 13px;
}
.estimate {
  border-top: 1px solid var(--line);
  padding-top: 9px;
}
.estimate strong {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.estimate a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 4px 12px 0 0;
}
.difference a {
  color: var(--kb-accent);
}
.difference .fields {
  flex-wrap: wrap;
}
details {
  font-size: 12px;
  color: var(--secondary);
}
summary {
  cursor: pointer;
}
.sig {
  color: #03684f;
}
.alert {
  background: #fff1df;
  color: #934614;
}
@media (max-width: 1050px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
