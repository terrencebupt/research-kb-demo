<script setup lang="ts">
import { useSession } from '../../application/session'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { computed, shallowRef, ref, nextTick, watch } from 'vue'
import { X, BookOpen, ClipboardCheck } from 'lucide-vue-next'
import type { Shelf, Claim, PaperAnswer } from '../../domain/paperQA'
import { previousOpening } from '../../domain/paperOpening'
import PaperBody from './PaperBody.vue'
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
  question?: string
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
// Lift only narrow-screen readers above the platform navigation. Retain the
// original ancestor chain for Escape, scoped theme variables and focus return.
watch(
  reader,
  (el, _, cleanup) => {
    if (!el || !el.showPopover) return
    const phone = window.matchMedia('(max-width: 610px)')
    function layout() {
      if (!el) return
      if (phone.matches) {
        el.popover = 'manual'
        if (!el.matches(':popover-open')) el.showPopover()
      } else if (el.hasAttribute('popover')) {
        el.hidePopover()
        el.removeAttribute('popover')
      }
    }
    layout()
    phone.addEventListener('change', layout)
    cleanup(() => phone.removeEventListener('change', layout))
  },
  { flush: 'post' },
)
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
const root = ref<HTMLElement>()
const earlier = computed(() =>
  !props.audit && props.question && session.data?.installation?.library === props.answer.library
    ? previousOpening(props.question, props.answer)
    : undefined,
)
const reference = computed(() =>
  props.answer.delivery?.references.find((r) => r.id === source.value?.id),
)
const purposes = computed(() => [
  ...new Set(
    props.answer.delivery?.paragraphs
      .filter((p) => p.citations.some((c) => c.id === source.value?.id))
      .map((p) => p.purpose) ?? [],
  ),
])
let trigger: HTMLElement | null = null
let clicked: HTMLElement | null = null
let position = 0
function rememberTarget(e: MouseEvent) {
  clicked = e.target instanceof Element ? e.target.closest('button') : null
}
function linkedClaim(id: string) {
  return [...(root.value?.querySelectorAll<HTMLButtonElement>('[data-evidence]') ?? [])].find(
    (b) => b.dataset.evidence === id,
  )
}
function keepInView(node: HTMLElement | undefined | null) {
  const scroll = root.value?.closest('.ag-messages')
  if (!scroll || !node) return
  const a = scroll.getBoundingClientRect(),
    b = node.getBoundingClientRect()
  if (b.y < a.y || b.bottom > a.bottom) scroll.scrollTop += b.y - a.y - a.height * 0.35
}
watch(
  () => props.active,
  (active) => {
    if (!active) source.value = undefined
  },
)
function inspect(c: Claim) {
  if (!reader.value?.contains(clicked ?? document.activeElement)) {
    trigger =
      clicked ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    if (!source.value) position = root.value?.closest('.ag-messages')?.scrollTop ?? 0
  }
  clicked = null
  emit('inspect')
  source.value = c
  nextTick(() => {
    keepInView(linkedClaim(c.id))
    reader.value?.scrollTo(0, 0)
    reader.value?.focus({ preventScroll: true })
  })
}

function close(toClaim = false) {
  if (!source.value) return
  const target = toClaim ? linkedClaim(source.value.id) : trigger
  source.value = undefined
  nextTick(() => {
    const scroll = root.value?.closest('.ag-messages')
    if (scroll && !toClaim) scroll.scrollTop = position
    if (toClaim) keepInView(target)
    target?.focus({ preventScroll: true })
  })
}
</script>
<template>
  <div
    ref="root"
    class="paper-response"
    @click.capture="rememberTarget"
    @keydown.esc.stop="close()"
  >
    <p v-if="answer.model === '本地降级'" role="status" class="fallback">
      <template v-if="answer.execution?.request?.purpose === '受约束生成'"
        >生成未通过，本次显示本地规则回答。可在核验过程中查看原因。</template
      ><template v-else>实时选证未完成，本次使用本地证据核验。可在核验过程中查看原因。</template>
    </p>
    <PaperBody :answer="answer" :selected="source?.id" inline @inspect="inspect" />
    <p v-if="!answer.delivery" class="summary">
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
    <div v-if="!answer.delivery && inlineFacts.length" class="facts">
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
        <div v-if="answer.facts.length" class="sources" role="group" aria-label="参考来源">
          <small>参考来源</small>
          <button
            v-for="f in answer.facts"
            :key="f.id"
            class="fact"
            :class="{ chosen: source?.id === f.id }"
            :aria-pressed="source?.id === f.id"
            :title="f.text"
            @click="inspect(f)"
          >
            <BookOpen :size="13" /> {{ f.id }} · {{ label(f) }} · 第 {{ f.source.page }} 页
          </button>
        </div>
      </template>
      <template #tools>
        <details v-if="earlier" class="old-opening">
          <summary>对照原答</summary>
          <div>
            <b>改造前 · P32 首段</b>
            <p>{{ earlier }}</p>
            <b>本轮首段</b>
            <p>{{ answer.delivery?.paragraphs[0]?.text }}</p>
            <small>同一公开问题与原文落点。旧版仅供阅读对照，不参与本轮评分。</small>
          </div>
        </details>
        <RouterLink v-if="issue && !audit" class="text-action" :to="issue.path"
          >查看治理记录</RouterLink
        >
        <details v-if="!audit">
          <summary>核验过程</summary>
          <template v-if="!library || !answer.delivery">
            <p>{{ answer.model }} {{ answer.tokens ? ' · ' + answer.tokens + ' tokens' : '' }}</p>
            <p v-if="answer.delivery">
              {{ answer.delivery.method }} · 库修订 {{ answer.revision }}
            </p>
            <p v-if="answer.delivery">规则摘要 · {{ answer.summary }}</p>
            <p v-for="line in answer.trace" :key="line">{{ line }}</p>
            <ExecutionTrace v-if="answer.execution" :run="answer.execution" />
            <p v-else>历史记录未采集结构化节点</p>
          </template>
          <template v-else>
            <p>
              {{ answer.delivery.method }} · 库修订 {{ answer.revision }} ·
              {{ citations.length }} 条依据
            </p>
            <p v-if="answer.model === '本地降级'">
              {{
                answer.execution?.request?.purpose === '受约束生成'
                  ? '模型正文未通过校验或请求失败，已保留原文依据。'
                  : '模型未返回可用的选证结果，回答依据已发布原文整理。'
              }}
            </p>
            <p v-if="canEvaluate">如需排查具体环节，请从“评测回答”进入评测中心。</p>
          </template>
        </details>
        <button v-if="canEvaluate" class="evaluate" @click="emit('evaluate')">
          <ClipboardCheck :size="14" /> 评测回答
        </button>
      </template>
    </AnswerReview>
    <button v-if="source" class="shade" aria-label="收起面板" @click="close()"></button>
    <section
      role="complementary"
      v-if="source"
      ref="reader"
      class="reader"
      tabindex="-1"
      aria-label="出处核验"
    >
      <div class="top">
        <strong>出处核验 · {{ source.id }}</strong
        ><button aria-label="关闭出处" class="icon-btn" @click="close()"><X :size="17" /></button>
      </div>
      <p v-if="!paper" role="alert">本轮引用的原件记录缺失，已停止定位。请重新核验。</p>
      <template v-else>
        <div v-if="citations.length > 1" class="targets">
          <button
            v-for="f in citations"
            :key="f.id"
            :aria-pressed="source.id === f.id"
            @click="inspect(f)"
          >
            {{ f.id }} · {{ label(f) }} {{ f.metric === '撤回' ? '' : f.metric }}
          </button>
        </div>
        <b class="tag">{{ label(source) }} · 第 {{ source.source.page }} 页</b>
        <span class="locator"
          >{{ row?.locator || row?.section || '原文摘录' }} · 文件 v{{ source.source.v }}</span
        >
        <div v-if="reference" class="evidence-use">
          <strong>{{ reference.role }}</strong><span>{{
            reference.role === '撤回依据' ? '仅核对撤回及原因' : purposes.join('、')
          }}</span>
          <button class="text-action" @click="close(true)">定位正文</button>
        </div>
        <p class="file-name">
          {{ source.source.title }} · 库修订 {{ answer.revision
          }}<template v-if="row"> · 行起点 {{ row.start }}</template>
        </p>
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
        <p class="claim">{{ source.text }}</p></template
      >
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
.reader[popover] {
  position: fixed;
  inset: 0;
  margin: 0;
  width: 100%;
  max-width: none;
  height: 100dvh;
  max-height: none;
  border: 0;
  padding: max(12px, env(safe-area-inset-top)) 14px max(12px, env(safe-area-inset-bottom));
  color: inherit;
}
.reader .withdrawn {
  color: #9c4c13;
  background: #fff5e6;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 12px;
}
.reader .top {
  position: sticky;
  top: -14px;
  background: white;
  z-index: 2;
  padding: 10px 0;
  border-bottom: var(--border);
  margin-top: -10px;
}
.reader {
  overscroll-behavior: contain;
}
.reader .file-name {
  font-size: 12px;
  color: #60708b;
}
.evidence-use {
  display: flex;
  gap: 7px;
  align-items: center;
  flex-wrap: wrap;
  background: #f4f7fb;
  border-radius: 8px;
  font-size: 13px;
  padding: 9px 11px;
  margin: 9px 0;
}
.evidence-use button {
  margin-left: auto;
  font-size: 13px;
}
.sources small {
  color: #657187;
}
.old-opening div {
  line-height: 1.7;
  padding: 12px;
  background: #f7f9fc;
  border-radius: 8px;
  font-size: 14px;
}
.old-opening p {
  margin: 4px 0 10px;
}
@container (max-width:610px) {
  .reader .top {
    top: -12px;
  }
  .sources small {
    width: 100%;
  }
}
</style>
