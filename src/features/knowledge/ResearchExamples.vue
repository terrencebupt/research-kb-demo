<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeft, ChevronRight, Plus } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import ResearchCases from './ResearchCases.vue'
const session = useSession()
const libs = computed(
  () => session.data?.knowledge.libraries.filter((l) => l.research && l.level >= 5) || [],
)
</script>
<template>
  <ResearchCases>
    <template #navigation>
      <header>
        <RouterLink class="action" to="/knowledge"><ArrowLeft />知识库</RouterLink>
        <h1>科研案例</h1>
        <span class="caption">本地样例 · 公开材料整理 · 不读取库内文档</span>
        <div class="push tools">
          <RouterLink class="action" to="/knowledge/assistant">科研助手</RouterLink>
          <template v-if="libs.length === 1">
            <RouterLink
              class="action"
              v-if="
                session.data?.evaluation.sources.some((t) => !t.app && t.library === libs[0].id)
              "
              :to="{
                path: '/operation/evaluations',
                query: { library: libs[0].id, from: 'examples' },
              }"
              >科研评测</RouterLink
            >
            <RouterLink
              class="action primary"
              :to="'/knowledge/' + libs[0].id + '/debug?mode=papers'"
              >进入库内问答 <ChevronRight
            /></RouterLink>
          </template>
          <RouterLink
            v-if="session.role === 'a'"
            class="action"
            :class="{ primary: libs.length !== 1 }"
            to="/knowledge/create?template=research"
            ><Plus />新建科研库</RouterLink
          >
        </div>
      </header>
      <div class="tools" v-if="libs.length > 1">
        进入库内问答
        <RouterLink
          v-for="l in libs"
          :key="l.id"
          class="action"
          :to="'/knowledge/' + l.id + '/debug?mode=papers'"
          >{{ l.name }}</RouterLink
        >
      </div>
    </template>
  </ResearchCases>
</template>
<style scoped>
header,
.tools {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}
header {
  gap: 15px;
}
</style>
