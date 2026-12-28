<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { askPreset, openPreset, presetName } from '../../application/researchPreset'
import { paperWorks, type PaperAnswer } from '../../domain/paperQA'
const shelf = openPreset()
const works = paperWorks(shelf)
const question = ref('')
const answer = shallowRef<PaperAnswer>()
function ask() {
  if (!question.value.trim()) return
  answer.value = askPreset(shelf, { question: question.value, previous: answer.value?.scope })
  question.value = ''
}
</script>
<template>
  <section class="view stack">
    <RouterLink to="/knowledge">返回知识库</RouterLink>
    <h1>科研智能助手</h1>
    <p>
      {{ presetName }} · {{ works.length }} 项研究 · {{ shelf.editions.length }} 份材料 · 本地核验
    </p>
    <form class="fields" @submit.prevent="ask">
      <input
        class="field"
        aria-label="科研问题"
        maxlength="500"
        v-model="question"
        placeholder="输入你的论文问题"
      /><button class="action solid" :disabled="!question.trim()">发送</button>
    </form>
    <article v-if="answer" class="stack">
      <strong>{{ answer.summary }}</strong>
      <p v-for="n in answer.notice" :key="n">{{ n }}</p>
      <a
        v-for="f in answer.facts"
        :key="f.id"
        :href="f.source.path"
        target="_blank"
        rel="noreferrer"
        >{{ f.label }} · 第 {{ f.source.page }} 页 · {{ f.text }}</a
      >
    </article>
    <RouterLink to="/knowledge/research">科研案例与错引测试</RouterLink>
  </section>
</template>
