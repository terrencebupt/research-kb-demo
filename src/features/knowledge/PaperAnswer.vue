<script setup lang="ts">
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { computed } from 'vue'
import { BookOpen, GitCompare } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import PaperBody from './PaperBody.vue'
import AnswerReview from './AnswerReview.vue'
import type { PaperAnswer, Shelf } from '../../domain/paperQA'
const p = defineProps<{ answer: PaperAnswer; shelf?: Shelf }>()
const s = useSession()
const items = computed(() => [...new Set(p.answer.facts.map((f) => f.source.item))])
const review = computed(
  () =>
    items.value.length >= 2 &&
    s.data?.governance.some((g) => g.id === p.answer.library && !g.summaryOnly),
)
</script>
<template>
  <div class="evidence-answer">
    <small v-if="answer.title" class="paper-title" :title="answer.title">{{ answer.title }}</small>
    <PaperBody :answer="answer" /><strong v-if="!answer.delivery">{{ answer.summary }}</strong>
    <AnswerReview
      v-if="shelf && answer.revision === shelf.revision"
      :shelf="shelf"
      :answer="answer"
    />
    <template v-else-if="!answer.delivery"
      ><div class="caution" v-for="n in answer.notice" :key="n">{{ n }}</div></template
    >
    <article v-for="f in answer.facts" :key="f.id">
      <div class="head">
        <b>{{ f.id }} · {{ f.label }}</b>
        <small v-if="answer.delivery"
          >{{ answer.delivery.references.find((r) => r.id === f.id)?.role }} ·
          {{ answer.delivery.references.find((r) => r.id === f.id)?.version }} · 文件 v{{
            f.source.v
          }}</small
        ><RouterLink :to="f.source.path" target="_blank" rel="noopener"
          ><BookOpen :size="14" />第 {{ f.source.page }} 页 · 核验原文</RouterLink
        >
      </div>
      <div>{{ f.text }}</div>
      <details>
        <summary>{{ f.source.title }} · 文件 v{{ f.source.v }} · 原文摘录</summary>
        <blockquote>{{ f.source.quote }}</blockquote>
      </details>
    </article>
    <div class="foot">
      <small
        >{{ answer.delivery?.method || answer.model }} · 库修订 {{ answer.revision }} ·
        {{ answer.elapsed }} ms {{ answer.tokens ? '· ' + answer.tokens + ' tokens' : '' }}</small
      >
      <RouterLink
        v-if="items.length"
        :to="{
          path: '/knowledge/' + answer.library + '/papers',
          query: { item: items[0], other: items[1] },
        }"
        ><GitCompare :size="14" />论文版本</RouterLink
      >
      <RouterLink
        v-if="review"
        :to="{
          path: '/knowledge/' + answer.library + '/health/issues',
          query: { view: 'papers', item: items[0], other: items[1] },
        }"
        >冲突治理</RouterLink
      >
    </div>
    <details>
      <summary>查看核验过程</summary>
      <div v-for="t in answer.trace" :key="t">{{ t }}</div>
      <ExecutionTrace v-if="answer.execution" :run="answer.execution" />
    </details>
  </div>
</template>
<style scoped>
.paper-title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.evidence-answer {
  grid-template-columns: minmax(0, 1fr);
  display: grid;
  gap: 10px;
  min-width: 0;
  overflow-wrap: anywhere;
  line-height: 1.65;
  font-size: 14px;
}
article {
  border: 1px solid var(--line, #e4e6ed);
  border-radius: 12px;
  padding: 12px 15px;
  background: white;
}
.head,
.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: 13px;
}
.head {
  margin-bottom: 6px;
}
.foot {
  justify-content: flex-start;
}
.foot small {
  margin-right: auto;
}
a {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  color: var(--kb-accent, #5146cb);
  text-decoration: none;
}
a:hover {
  text-decoration: underline;
}
details,
small {
  color: var(--secondary, #696c7d);
  font-size: 12px;
}
article details {
  margin-top: 6px;
}
summary {
  cursor: pointer;
}
blockquote {
  margin: 6px 0;
  border-left: 2px solid #cbc8f4;
  padding-left: 10px;
  white-space: pre-wrap;
}
.caution {
  background: #fff7e6;
  color: #865513;
  border-radius: 9px;
  padding: 8px 12px;
  font-size: 13px;
}
</style>
