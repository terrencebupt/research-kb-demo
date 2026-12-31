<script setup lang="ts">
import { ref, computed } from 'vue'
import { examples } from '../../domain/evaluationExamples'
const p = defineProps<{ code: string; title: string }>()
const term = ref(''),
  failed = ref(false),
  id = ref('')
const rows = computed(() => examples[p.code])
const shown = computed(() =>
  rows.value.filter(
    (x) =>
      (!failed.value || x.status === '未通过') &&
      (x.id + x.question).toLowerCase().includes(term.value.trim().toLowerCase()),
  ),
)
const current = computed(() => shown.value.find((x) => x.id === id.value) || shown.value[0])
</script>
<template>
  <section class="panel stack">
    <div class="line">
      <h2>{{ title }}</h2>
      <strong class="state"
        >只读 · 通过 {{ rows.filter((r) => r.status === '通过').length }} /
        {{ rows.length }}</strong
      >
    </div>
    <p class="callout">
      {{ code === 'design' ? 'S1 设计样例，仅用于演示诊断。' : 'P6.1 冻结记录，按归档原样展示。' }}
      不计入当前任务成绩，不执行模型调用。
    </p>
    <div class="line">
      <input aria-label="查找归档题目" v-model="term" placeholder="题号或问题" /><label
        class="check"
        ><input type="checkbox" v-model="failed" />只看未通过</label
      >
    </div>
    <label v-if="current"
      >归档题目 · {{ shown.length }} 题<select
        :value="current.id"
        @change="id = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="r in shown" :value="r.id" :key="r.id">
          {{ r.id }}　{{ r.status }}　{{ r.question }}
        </option>
      </select></label
    >
    <template v-if="current">
      <strong>{{ current.id }}　{{ current.question }}</strong>
      <h3>{{ code === 'design' ? '模拟回答' : '当时交付的回答' }} · {{ current.status }}</h3>
      <p class="answer">{{ current.answer || '原记录未保留回答' }}</p>
      <small v-for="v in current.notes" :key="v">{{ v }}</small>
      <details v-if="current.steps.length">
        <summary>原始步骤标记 · 未保留逐步耗时与完整候选</summary>
        <p v-for="(v, i) in current.steps" :key="i">{{ v }}</p>
      </details>
    </template>
    <p v-else>无匹配题目</p>
  </section>
</template>
<style scoped>
.answer {
  white-space: pre-wrap;
  line-height: 1.85;
  overflow-wrap: anywhere;
}
input {
  max-width: 16rem;
}
select {
  width: 100%;
  min-width: 0;
}
</style>
