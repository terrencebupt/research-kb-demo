<script setup lang="ts">
import { useSession } from '../../application/session'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { computed, shallowRef, ref, nextTick, watch } from 'vue'
import { X, BookOpen, ClipboardCheck } from 'lucide-vue-next'
import type { Shelf, Claim, PaperAnswer } from '../../domain/paperQA'
import AnswerReview from './AnswerReview.vue'
import OriginalEvidence from './OriginalEvidence.vue'
import { statistic, versionName } from '../../domain/paperReview'
import { presetId } from '../../domain/paperSources'
const props = defineProps<{
  shelf: Shelf
  answer: PaperAnswer
  canEvaluate: boolean
  active: boolean
  audit?: boolean
}>()
const emit = defineEmits<{ evaluate: []; inspect: [] }>()
const session = useSession()
const issue = computed(() =>
  session.data?.paperIssues?.find(
    (i) => i.issueId === props.answer.decision?.issueId && i.library === props.answer.library,
  ),
)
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
// If the conclusion already names the endpoint and effect, show the estimate once.
const inlineFacts = computed(() => {
  const { facts, summary } = props.answer
  const withdrawalOnly = facts.every((f) => f.metric === '撤回')
  return facts.flatMap((f) => {
    if (f.metric === '撤回' && !withdrawalOnly) return []
    const cited = summary.includes('[' + f.id + ']')
    if (cited && f.metric === 'P' && summary.includes('P = ' + f.value?.[0])) return []
    const concise = cited && f.metric !== 'count' && !!f.value?.length
    return [{ f, cited, text: concise ? statistic(f) : f.text }]
  })
})
let trigger: HTMLElement | null = null
watch(
  () => props.active,
  (active) => {
    if (!active) source.value = undefined
  },
)
function inspect(c: Claim) {
  if (!reader.value?.contains(document.activeElement)) {
    trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  emit('inspect')
  source.value = c
  nextTick(() => {
    reader.value?.scrollTo(0, 0)
    reader.value?.focus({ preventScroll: true })
  })
}

function close() {
  if (!source.value) return
  source.value = undefined
  nextTick(() => trigger?.focus({ preventScroll: true }))
}
</script>
<template>
  <div class="paper-response" @keydown.esc="close">
    <p v-if="answer.model === '本地降级'" role="status" class="fallback">
      实时选证未完成，本次使用本地证据核验。可在核验过程中查看原因。
    </p>
    <p class="summary">
      <template v-for="(part, j) in parts(answer)" :key="j">
        <button
          v-if="typeof part !== 'string'"
          class="cite"
          :title="label(part) + ' · 第 ' + part.source.page + ' 页'"
          @click="inspect(part)"
        >
          {{ part.id }}
        </button>
        <template v-else>
          <template
            v-for="(piece, k) in part.split(
              /(P = [0-9.]*[0-9]|未达到统计显著性|达到统计显著性|未达显著|显著低于 1)/,
            )"
            :key="k"
            ><strong v-if="k % 2">{{ piece }}</strong
            ><template v-else>{{ piece }}</template></template
          >
        </template>
      </template>
    </p>
    <div v-if="inlineFacts.length" class="facts">
      <div v-for="{ f, cited, text } in inlineFacts" :key="f.id">
        <span>{{ label(f) }}<span v-if="retracted(f)"> · 已撤回</span></span>
        <p>
          {{ text }}
          <button v-if="!cited" class="cite" @click="inspect(f)">{{ f.id }}</button>
        </p>
      </div>
    </div>
    <AnswerReview :shelf="shelf" :answer="answer" inline @inspect="inspect">
      <template #references>
        <div v-if="answer.facts.length" class="sources">
          <button
            v-for="f in answer.facts"
            :key="f.id"
            class="fact"
            :class="{ chosen: source === f }"
            :title="f.text"
            @click="inspect(f)"
          >
            <BookOpen :size="13" /> {{ f.id }} · {{ label(f) }} · 第 {{ f.source.page }} 页
          </button>
        </div>
      </template>
      <template #tools>
        <RouterLink v-if="issue && !audit" class="text-action" :to="issue.path"
          >查看治理记录</RouterLink
        >
        <details v-if="!audit">
          <summary>核验过程</summary>
          <p>{{ answer.model }} {{ answer.tokens ? ' · ' + answer.tokens + ' tokens' : '' }}</p>
          <p v-for="line in answer.trace" :key="line">{{ line }}</p>
          <ExecutionTrace v-if="answer.execution" :run="answer.execution" />
          <p v-else>历史记录未采集结构化节点</p>
        </details>
        <button v-if="canEvaluate" class="evaluate" @click="emit('evaluate')">
          <ClipboardCheck :size="14" /> 评测回答
        </button>
      </template>
    </AnswerReview>
    <button v-if="source" class="shade" aria-label="收起面板" @click="close"></button>
    <section
      role="complementary"
      v-if="source && paper"
      ref="reader"
      class="reader"
      tabindex="-1"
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
      <OriginalEvidence
        :key="
          [
            answer.execution?.id,
            source.source.item,
            source.source.index,
            source.id,
            source.metric,
          ].join('/')
        "
        :claim="source"
        :answer-id="answer.execution?.answerId"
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
.sources,
.fact,
.evaluate {
  display: flex;
  align-items: center;
  gap: 6px;
}
.top {
  justify-content: space-between;
}
.sources {
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0;
}
.fact {
  padding: 5px 9px;
  color: #465574;
  background: #f7f9fc;
  border: 1px solid #e4e9f2;
  border-radius: 7px;
  font-size: 12px;
  line-height: 1.55;
}
.fact:hover,
.fact.chosen {
  background: var(--soft);
  color: var(--kb-accent);
  border-color: #b6c9ff;
}
.facts {
  margin: 10px 0;
}
.facts > div {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  font-variant-numeric: tabular-nums;
  padding: 6px 0;
  gap: 10px;
  align-items: baseline;
  font-size: 14px;
}
.facts > div + div {
  border-top: 1px solid var(--border-soft);
}
.facts span {
  font-size: 12px;
  color: var(--secondary);
}
.facts span span {
  color: #a0440f;
}
.fallback {
  color: #915009;
  font-size: 13px;
  line-height: 1.6;
}
.summary {
  font-size: 16px;
  line-height: 1.9;
  font-weight: 400;
}
.summary strong {
  white-space: nowrap;
  font-weight: 600;
}
.cite {
  color: var(--kb-accent);
  font-size: 12px;
  line-height: 1.65;
  vertical-align: 2px;
  padding: 0 5px;
  margin: 0 2px;
  border-radius: 5px;
  background: var(--tint);
  font-weight: 600;
}
.cite:hover {
  color: white;
  background: var(--kb-accent);
}
summary {
  cursor: pointer;
}
.evaluate:hover,
summary:hover {
  color: var(--kb-accent);
}
.reader {
  overflow: auto;
  border-left: var(--border);
  padding: 14px 20px;
  line-height: 1.7;
  overflow-wrap: anywhere;
  background: white;
}
.reader:focus {
  outline: 0;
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
.reader :deep(blockquote) {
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
@container (min-width: 1010px) {
  .reader {
    width: 40%;
    box-shadow: none;
  }
  .shade {
    display: none;
  }
}
@container (max-width:610px) {
  .facts > div {
    grid-template-columns: 78px minmax(0, 1fr);
    gap: 5px;
    font-size: 13px;
  }
  .fallback {
    color: #915009;
    font-size: 13px;
    line-height: 1.6;
  }
  .summary {
    font-size: 15px;
    line-height: 1.85;
  }
  .fact {
    padding: 5px;
    font-size: 11px;
  }
  .reader {
    padding: 12px;
    width: 100%;
  }
}
.reader .withdrawn {
  color: #9c4c13;
  background: #fff5e6;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 12px;
}
</style>
