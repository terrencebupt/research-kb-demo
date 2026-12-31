<script setup lang="ts">
import { appPath } from '../../infra/paths'
import { computed, ref } from 'vue'
import {
  ChevronDown,
  GitCompare,
  TriangleAlert,
  CircleCheck,
  Info,
  BookOpen,
  ArrowUpRight,
} from 'lucide-vue-next'
import type { Shelf, PaperAnswer, Claim } from '../../domain/paperQA'
import { reviewAnswer, statistic, versionName } from '../../domain/paperReview'

const props = defineProps<{ answer: PaperAnswer; shelf: Shelf; inline?: boolean }>()
const emit = defineEmits<{ inspect: [claim: Claim] }>()
const detail = computed(
  () => props.answer.record?.review ?? reviewAnswer(props.shelf, props.answer),
)
const pair = computed(() => detail.value.pair)
const expanded = ref(false)
const countOnly = computed(() =>
  pair.value?.columns.every((c) => c.claims.every((f) => f.metric === 'count')),
)
const alignedCounts = computed(
  () =>
    pair.value?.columns[0].outcome.counts.join() === pair.value?.columns[1].outcome.counts.join(),
)
const notes = computed(() =>
  props.answer.delivery
    ? []
    : props.answer.notice.filter((n) => {
        if (n === props.answer.basis?.governanceNotice) return false
        if (
          (detail.value.old || detail.value.withdrawal) &&
          (n.startsWith('涉及已撤回') || n.startsWith('已撤回稿仅供'))
        )
          return false
        return true
      }),
)
function open(c: Claim) {
  if (props.inline) emit('inspect', c)
  else if (c.source.path.startsWith('/knowledge/'))
    window.open(appPath(c.source.path), '_blank', 'noopener,noreferrer')
}
</script>
<template>
  <div v-if="detail.heading || notes.length" class="review" :class="[detail.tone, { inline }]">
    <div class="review-head">
      <component
        :is="detail.tone === 'same' ? CircleCheck : detail.tone === 'risk' ? TriangleAlert : Info"
        :size="16"
      />
      <strong>{{ answer.delivery?.governance || detail.heading || '引用提示' }}</strong>
      <span v-if="pair" class="status"
        >{{ pair.endpoint }}{{ answer.delivery?.governance ? '' : ' · ' + pair.status }}</span
      >
      <button v-if="pair" :aria-expanded="expanded" class="expand" @click="expanded = !expanded">
        <GitCompare :size="14" />{{ expanded ? '收起对比' : '对比两版' }}<ChevronDown :size="13" />
      </button>
    </div>
    <p v-if="pair && (!answer.delivery || expanded || !inline)">
      {{ pair.reason }}
    </p>
    <p v-for="n in notes" :key="n">{{ n }}</p>
    <div v-if="(detail.old || detail.withdrawal) && (!answer.delivery || expanded)" class="warning">
      <span v-if="detail.old || detail.withdrawal"
        >{{
          detail.old || detail.withdrawal?.text.includes('统计分析错误')
            ? '初稿已撤回，仅供追溯。'
            : '该稿已撤回，仅供追溯。'
        }}{{
          detail.withdrawal?.text.includes('统计分析错误') ? '作者说明原统计分析有误。' : ''
        }}</span
      >
      <button v-if="detail.withdrawal" @click="open(detail.withdrawal)">
        {{ detail.withdrawal.id }} · 核对撤回依据 <ArrowUpRight :size="13" />
      </button>
    </div>
    <div v-if="pair && expanded" class="matrix-wrap">
      <div class="compare" aria-label="双版本对比" role="group">
        <section v-for="col in pair.columns" :key="col.edition.id">
          <div class="version">
            <b>{{ versionName(col.edition) }}</b><span
              v-if="col.edition.results?.withdrawal"
              class="withdrawn"
              >已撤回</span
            >
          </div>
          <small
            >{{ col.edition.date || col.edition.fields.year }} ·
            {{ col.edition.fields.venue }}</small
          >
          <div class="stats">
            <button
              v-for="c in col.claims"
              :key="c.id"
              :aria-label="
                '核验 ' + c.id + ' ' + versionName(col.edition) + ' 第 ' + c.source.page + ' 页'
              "
              @click="open(c)"
            >
              <b v-if="c.metric !== 'count'">{{ statistic(c) }}</b>
              <b v-else>{{ c.text }}</b>
              <span
                v-if="c.significant !== undefined"
                :class="{ different: detail.tone !== 'same' }"
                >{{ c.significant ? '达到统计显著性' : '未达统计显著性' }}</span
              >
              <span class="loc"
                ><BookOpen :size="13" />{{ c.id }} · 第 {{ c.source.page }} 页
                {{ col.edition.anchors[c.source.index]?.locator }} <ArrowUpRight :size="12"
              /></span>
            </button>
          </div>
          <div v-if="!countOnly" class="counts" :class="{ different: !alignedCounts }">
            {{ /^AP[- ]extract$/i.test(col.outcome.arm) ? '穿心莲组' : col.outcome.arm }}
            {{ col.outcome.counts[0] }}<br />{{
              col.outcome.control.toLowerCase() === 'placebo' ? '安慰剂组' : col.outcome.control
            }}
            {{ col.outcome.counts[1] }}
          </div>
        </section>
      </div>
      <p class="compare-note">
        {{
          alignedCounts ? '两版事件数与分母相同。' : '请核对两版事件数及分母。'
        }}点击指标核对对应原文。
      </p>
    </div>
  </div>
  <slot name="references" />
  <div :class="{ explanations: inline }">
    <details class="why">
      <summary>为什么这样回答？</summary>
      <p v-if="answer.delivery" class="scope">
        库修订 {{ answer.revision }} · {{ answer.delivery.method }} ·
        {{ answer.basis?.range || '当前可用材料' }}
      </p>
      <p v-if="answer.title" class="title">{{ answer.title }}</p>
      <ul>
        <li v-for="text in detail.why" :key="text">{{ text }}</li>
      </ul>
      <div v-if="answer.facts.length" class="path">
        <button v-for="f in answer.facts" :key="f.id" @click="open(f)">
          {{ f.id }} · {{ f.metric }} · {{ f.label.split(' · ')[0] }} 第 {{ f.source.page }} 页
        </button>
      </div>
    </details>
    <slot name="tools" />
  </div>
</template>
<style scoped>
.explanations {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  align-items: baseline;
  font-size: 12px;
  color: #626e83;
}
.explanations .why {
  margin: 0;
  color: inherit;
}
.explanations :deep(details[open]) {
  width: 100%;
  min-width: 0;
}
.explanations :deep(summary) {
  cursor: pointer;
}
.explanations :deep(summary:hover) {
  color: var(--kb-accent);
}
.explanations :deep(details > p) {
  line-height: 1.7;
}

.review {
  --tone: #535c6e;
  --fill: #f6f7f9;
  --edge: #e3e6ea;
  font-size: 13px;
  line-height: 1.65;
  background: var(--fill);
  border: 1px solid var(--edge);
  border-radius: 12px;
  padding: 11px 14px;
  color: var(--secondary);
  margin: 10px 0;
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.review.inline {
  border: 0;
  border-left: 3px solid var(--edge);
  border-radius: 3px 9px 9px 3px;
  padding: 9px 13px;
  margin: 12px 0;
}
.risk {
  --tone: #96520d;
  --fill: #fffaef;
  --edge: #f5dfb8;
}
.method {
  --tone: #3255b2;
  --fill: #f4f7ff;
  --edge: #dfe7ff;
}
.same {
  --tone: #196b51;
  --fill: #f2faf6;
  --edge: #cfe7da;
}
.review-head,
.expand,
.version,
.loc,
.warning,
.path {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.review-head {
  color: var(--tone);
}
.review-head strong {
  font-size: 14px;
}
.status,
.compare-note,
small {
  font-size: 12px;
  color: var(--secondary);
}
.expand {
  margin-left: auto;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 7px;
  color: var(--tone);
  background: white;
  border: 1px solid var(--edge);
  font-size: 12px;
}
.expand[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}
.review p,
.warning {
  margin-top: 5px;
}
.warning,
.withdrawn {
  color: #975010;
}
.warning button,
.path button,
.loc {
  color: var(--kb-accent, #345bd1);
  font-size: 12px;
}
.warning button:hover,
.path button:hover {
  text-decoration: underline;
}
.compare {
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border: 1px solid var(--edge);
  background: white;
  border-radius: 10px;
  overflow: hidden;
}
.compare section {
  padding: 12px;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.compare section + section {
  border-left: 1px solid var(--edge);
}
.version {
  color: var(--ink);
  font-size: 14px;
}
.version + small {
  min-height: 3.3em;
}
.withdrawn {
  font-size: 11px;
  background: #fff3d9;
  border-radius: 4px;
  padding: 0 5px;
}
.stats {
  margin: 9px 0;
  display: grid;
  gap: 5px;
}
.stats button {
  padding: 8px;
  border: 1px solid transparent;
  background: #f8f9fc;
  text-align: left;
  border-radius: 8px;
  display: grid;
  gap: 3px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.stats button:hover {
  border-color: #b8c9fa;
}
.stats b {
  color: var(--ink);
  font-weight: 600;
}
.different {
  color: var(--tone);
  font-weight: 500;
}
.counts {
  margin-top: auto;
  font-size: 12px;
  line-height: 1.6;
}
.why {
  font-size: 12px;
  color: var(--secondary);
  margin: 10px 0;
}
.why summary {
  cursor: pointer;
  width: fit-content;
}
.why[open] {
  background: #fafbfc;
  border-radius: 8px;
  padding: 10px 12px;
}
.why summary:hover,
.why[open] summary {
  color: var(--kb-accent, #345bd1);
}
.title {
  margin-top: 7px;
  color: var(--ink);
}
ul {
  padding: 0 0 0 16px;
  margin: 5px 0;
}
@container (max-width:430px) {
  .compare section {
    padding: 7px;
  }
  .stats button {
    padding: 5px;
  }
  .loc {
    display: block;
  }
  .loc svg {
    display: none;
  }
  .compare small {
    min-height: 4.2em;
    line-height: 1.4;
  }
  .status {
    order: 3;
    width: 100%;
  }
  .review-head {
    gap: 4px;
  }
}
.review.inline {
  border: 1px solid var(--border-soft, #e4e9f2);
  background: white;
  border-radius: 9px;
}
.review.inline .review-head strong {
  border-radius: 5px;
  background: var(--fill);
  padding: 2px 7px;
}
.review.inline .expand {
  margin-left: auto;
}
.scope {
  font-size: 13px;
  color: #657187;
}
</style>
