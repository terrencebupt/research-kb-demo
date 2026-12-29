<script setup lang="ts">
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { computed, shallowRef, ref, nextTick, watch } from 'vue'
import { X, ChevronRight, ClipboardCheck } from 'lucide-vue-next'
import type { Shelf, Claim, PaperAnswer } from '../../domain/paperQA'
import AnswerReview from './AnswerReview.vue'
import OriginalEvidence from './OriginalEvidence.vue'
import { versionName } from '../../domain/paperReview'
import { presetId } from '../../domain/paperSources'
const props = defineProps<{ shelf: Shelf; answer: PaperAnswer; canEvaluate: boolean }>()
const emit = defineEmits<{ evaluate: [] }>()
const library = computed(() =>
  props.answer.library === presetId ? undefined : props.answer.library,
)
const editions = computed(() => props.shelf.editions)
const source = shallowRef<Claim>()
const reader = ref<HTMLElement>()
const citations = computed(() => props.answer.facts)
const paper = computed(() => editions.value.find((e) => e.id === source.value?.source.item))
const row = computed(() => paper.value?.anchors[source.value?.source.index ?? -1])
watch(
  () => props.answer,
  (answer) => {
    if (source.value) source.value = answer.facts.find((f) => f.id === source.value?.id)
  },
)
function label(c: Claim) {
  const e = editions.value.find((e) => e.id === c.source.item)
  return e ? versionName(e) : c.label.split(' · ')[0]
}
function retracted(c: Claim) {
  const e = editions.value.find((e) => e.id === c.source.item)
  return e?.fields.kind === '预印本' && !!e.results?.withdrawal
}
function parts(a: PaperAnswer) {
  return a.summary
    .split(/(\[E\d+\])/)
    .map((text) => a.facts.find((f) => '[' + f.id + ']' === text) ?? text)
}
function inspect(c: Claim) {
  source.value = c
  nextTick(() => reader.value?.scrollTo(0, 0))
}

function close() {
  source.value = undefined
}
</script>
<template>
  <div class="paper-response" @keydown.esc="close">
    <small>{{ answer.model }} {{ answer.tokens ? ' · ' + answer.tokens + ' tokens' : '' }}</small>
    <p class="summary">
      <template v-for="(part, j) in parts(answer)" :key="j">
        <button v-if="typeof part !== 'string'" class="cite" @click="inspect(part)">
          {{ part.id }}
        </button>
        <template v-else>{{ part }}</template>
      </template>
    </p>
    <AnswerReview :shelf="shelf" :answer="answer" inline @inspect="inspect" />
    <button
      v-for="f in answer.facts"
      :key="f.id"
      class="fact"
      :class="{ chosen: source === f }"
      @click="inspect(f)"
    >
      <span
        ><b>{{ f.id }} · {{ label(f) }}</b
        >第 {{ f.source.page }} 页 <span class="flag" v-if="retracted(f)">· 已撤回</span></span
      ><span>{{ f.text }}</span
      ><ChevronRight :size="16" />
    </button>

    <div class="tools">
      <button v-if="canEvaluate" class="evaluate" @click="emit('evaluate')">
        <ClipboardCheck :size="14" />评测回答
      </button>
      <details>
        <summary>核验过程</summary>
        <p v-for="line in answer.trace" :key="line">{{ line }}</p>
        <ExecutionTrace v-if="answer.execution" :run="answer.execution" />
        <p v-else>历史记录未采集结构化节点</p>
      </details>
    </div>
    <button v-if="source" class="shade" aria-label="收起面板" @click="close"></button>
    <section
      role="complementary"
      v-if="source && paper"
      ref="reader"
      class="reader"
      aria-label="出处核验"
    >
      <div class="top">
        <strong>出处核验 · {{ source.id }}</strong
        ><button aria-label="关闭出处" class="icon-btn" @click="close"><X :size="17" /></button>
      </div>
      <div v-if="citations.length > 1" class="targets">
        <button v-for="f in citations" :key="f.id" :aria-pressed="source === f" @click="inspect(f)">
          {{ f.id }} · {{ label(f) }} {{ f.metric === '撤回' ? '' : f.metric }}
        </button>
      </div>
      <b class="tag">{{ label(source) }} · 第 {{ source.source.page }} 页</b>
      <span class="locator">{{ row?.locator || row?.section || '原文摘录' }}</span>
      <p v-if="retracted(source)" class="withdrawn">
        此稿已撤回，数据仅供追溯。请核对正式版和作者声明。
      </p>
      <blockquote>{{ source.source.quote }}</blockquote>
      <OriginalEvidence
        :key="[source.source.item, source.source.index, source.id, source.metric].join('/')"
        :claim="source"
        :edition="paper"
        :library="library"
        :revision="shelf.revision"
      />
      <h3>{{ paper.fields.title || paper.name }}</h3>
      <p>{{ paper.fields.venue }} · {{ paper.date || paper.fields.year }}</p>
      <p v-if="paper.fields.doi">DOI {{ paper.fields.doi }}</p>
      <p class="claim">{{ source.text }}</p>
    </section>
  </div>
</template>
<style scoped>
.paper-response {
  --border: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.top,
.tools {
  display: flex;
  align-items: center;
  gap: 9px;
}
.top {
  justify-content: space-between;
}
.cite {
  background: var(--tint);
}
.fact:hover,
.fact.chosen {
  background: #f7f9ff;
  border-color: #a9bff8;
}
.tools button:hover,
.tools summary:hover {
  color: var(--kb-accent);
}
.summary {
  font-size: 16px;
  line-height: 1.75;
  font-weight: 500;
  margin: 10px 0 15px;
}
.cite {
  color: var(--kb-accent);
  font-size: 12px;
  vertical-align: 2px;
  padding: 0 5px;
  border-radius: 5px;
}
.fact {
  display: grid;
  text-align: left;
  grid-template-columns: 108px 1fr auto;
  align-items: center;
  width: 100%;
  padding: 12px 14px;
  gap: 12px;
  border: var(--border);
  border-radius: 11px;
  margin: 7px 0;
  font-size: 13px;
  line-height: 1.65;
}
.fact > span:first-child,
.fact svg {
  font-size: 12px;
  color: var(--muted);
}
.fact b {
  display: block;
  color: var(--kb-accent);
  font-weight: 500;
  font-size: 13px;
}
.tools {
  font-size: 12px;
  align-items: baseline;
  color: var(--muted);
  gap: 18px;
  margin-top: 12px;
}
.tools button {
  white-space: nowrap;
}
.tools summary {
  cursor: pointer;
  margin-bottom: 3px;
}
.tools button svg {
  margin-right: 6px;
}
.reader {
  width: clamp(370px, 38%, 590px);
  overflow: auto;
  border-left: var(--border);
  padding: 14px 20px;
  line-height: 1.7;
  overflow-wrap: anywhere;
  background: white;
}
.reader .top {
  padding: 0;
  margin-bottom: 10px;
}
.reader h3 {
  margin: 14px 0;
  font-size: 16px;
  line-height: 1.55;
}
.reader p {
  color: var(--secondary);
  font-size: 13px;
  margin: 6px 0;
}
.reader .claim {
  margin: 14px 0 24px;
  font-size: 14px;
  color: var(--ink);
}
.reader .caption {
  font-size: 12px;
  margin-top: 12px;
}

.targets {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0 0 12px;
}
.targets button {
  font-size: 12px;
  line-height: 1.5;
  padding: 4px 7px;
  border: 1px solid var(--line);
  border-radius: 7px;
}
.targets button[aria-pressed='true'] {
  background: var(--tint);
  border-color: #b6c9ff;
  color: var(--kb-accent);
}
.locator {
  font-size: 12px;
  margin-left: 8px;
  color: var(--secondary);
}
blockquote {
  margin: 9px 0 0;
  padding: 9px 12px;
  background: var(--soft);
  border-radius: 9px;
  white-space: pre-line;
  font:
    15px/1.55 Georgia,
    serif;
}

.reader {
  position: absolute;
  inset: 0 0 0 auto;
  z-index: 4;
  width: min(490px, 95%);
  box-shadow: -8px 0 30px #121d3510;
}
.shade {
  position: absolute;
  inset: 0;
  z-index: 3;
  background: #172a491c;
}
@container (max-width:610px) {
  .fact {
    grid-template-columns: 1fr auto;
    gap: 4px;
  }
  .fact b {
    display: inline;
    margin-right: 6px;
  }
  .fact span + span {
    grid-row: 2;
    grid-column: 1/3;
  }
}
.reader .withdrawn {
  color: #9c4c13;
  background: #fff5e6;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 12px;
}
.fact .flag {
  color: #9c4c13;
  font-weight: 500;
}

.tools {
  flex-wrap: wrap;
  row-gap: 6px;
}
.tools .evaluate {
  color: var(--kb-accent);
}
</style>
