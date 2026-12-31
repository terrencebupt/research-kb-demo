<script setup lang="ts">
// Old deep links can bring a checked original answer or a library into the
// evaluation centre. They have no independent runner or score store.
import { useRoute, useRouter } from 'vue-router'
import { center, contextQuery, destination } from '../../app/evaluationRoutes'
import { presetId } from '../../domain/paperSources'
import type { Sample } from '../../domain/paperAudit'
import HistoricalSummary from '../evaluations/HistoricalSummary.vue'
import ExecutionTrace from './ExecutionTrace.vue'
import { textOf } from '../../domain/paperQA'
defineProps<{ sample?: Sample }>()
const router = useRouter()
const q = useRoute().query
const context = contextQuery(q)
</script>
<template>
  <section class="stack" style="padding: var(--gutter); max-width: 960px; overflow-wrap: anywhere">
    <h1>评测中心</h1>
    <h2>科研核验 · {{ q.library === presetId ? '公开摘录 · 历史回放' : '科研评测' }}</h2>
    <p>
      题集、执行进度与逐题报告已统一到评测中心。{{
        q.library === presetId ? '回放仅使用历史摘录，不代表当前库的结果。' : ''
      }}
    </p>
    <HistoricalSummary v-if="!sample && q.library === presetId" />
    <template v-if="sample?.answer">
      <h3>{{ sample.question }}</h3>
      <p style="white-space: pre-wrap">{{ textOf(sample.answer) }}</p>
      <ExecutionTrace v-if="sample.answer.execution" :run="sample.answer.execution" />
      <p>仅展示历史原答，未重新评分。</p>
    </template>
    <div class="actions">
      <RouterLink
        v-if="sample && q.library !== presetId"
        class="action"
        :to="{ path: center, query: { ...context, tab: 'answers', answer: q.answer } }"
        >核验原答</RouterLink
      >
      <RouterLink
        class="action primary"
        :to="{ path: center, query: { ...context, tab: 'tasks', search: q.case || q.search } }"
        >评测任务</RouterLink
      >
      <RouterLink class="action" :to="{ path: center, query: context }">题集管理</RouterLink>
      <button class="text-action" @click="router.push(destination(q))">
        {{ q.from === 'chat' ? '返回科研助手' : '返回来源' }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
</style>
