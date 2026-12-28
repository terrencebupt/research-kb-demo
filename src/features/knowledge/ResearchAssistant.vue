<script setup lang="ts">
import { computed, shallowRef, ref, defineAsyncComponent, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '../../application/session'
import { openPreset, presetName } from '../../application/researchPreset'
import { usePapers } from './usePapers'
import ResearchRoom from './ResearchRoom.vue'
import type { Sample } from '../../domain/paperAudit'
const Evaluation = defineAsyncComponent(() => import('./PaperEvaluation.vue'))
const session = useSession(),
  route = useRoute(),
  router = useRouter()
const libraries = computed(
  () =>
    session.data?.knowledge.libraries.filter(
      (l) => l.research && l.level >= 5 && l.state === '使用中',
    ) || [],
)
const library = computed(() => libraries.value.find((l) => l.id === route.query.library))
const preset = !('library' in route.query) ? openPreset() : undefined
const { shelf, error, load } = usePapers({
  get library() {
    return library.value
  },
})
const evaluating = ref(route.query.view === 'evaluation')
const sample = shallowRef<Sample>()
function evaluate(x?: Sample) {
  sample.value = x
  evaluating.value = true
}
watch(shelf, () => {
  sample.value = undefined
})
function switchLibrary(e: Event) {
  const id = (e.target as HTMLSelectElement).value
  router.push({ path: '/knowledge/assistant', query: id ? { library: id } : {} })
}
</script>
<template>
  <section class="kb assistant">
    <header v-if="!evaluating || !(preset || shelf)">
      <RouterLink to="/knowledge">知识库</RouterLink><span>/</span>
      <h1>科研智能助手</h1>
      <select
        v-if="libraries.length"
        :value="library?.id || ''"
        aria-label="选择科研知识库"
        @change="switchLibrary"
      >
        <option value="">{{ presetName }}</option>
        <option v-for="l in libraries" :key="l.id" :value="l.id">{{ l.name }}</option>
      </select>
      <button class="action push" v-if="preset || shelf" @click="evaluate()">评测中心</button>
      <RouterLink class="action" to="/knowledge/research">案例与错引测试</RouterLink>
    </header>
    <Evaluation
      v-if="evaluating && (preset || shelf)"
      :preset="preset"
      :library="library"
      embedded
      :sample="sample"
      @back="evaluating = false"
    />
    <ResearchRoom v-if="preset" v-show="!evaluating" @evaluate="evaluate" :shelf="preset" />
    <ResearchRoom
      v-else-if="library && shelf"
      v-show="!evaluating"
      @evaluate="evaluate"
      :library="library"
      :shelf="shelf"
      :key="[library.id, library.revision, session.data?.knowledge.accessRevision].join('/')"
    />
    <div class="unavailable" v-else>
      <p>
        {{
          !library
            ? '当前身份无权使用该科研库，或知识库已不可用。'
            : error || '正在核对可用论文与权限…'
        }}
      </p>
      <button v-if="error" class="action" @click="load">重试</button>
      <RouterLink class="action" to="/knowledge/assistant">回到公开示范库</RouterLink>
    </div>
  </section>
</template>
<style scoped>
.assistant {
  display: flex;
  flex-direction: column;
  height: 100%;
  container-type: inline-size;
  container-name: assistant;
}
header {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 62px;
  padding: 12px 22px;
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}
header h1 {
  font-size: 16px;
  line-height: 22px;
}
header > a:first-child {
  color: var(--secondary);
}
header > a:first-child:hover {
  color: var(--kb-accent);
}
header span {
  color: var(--zinc-300);
}
select {
  max-width: 240px;
  background: var(--soft);
  border: 0;
  padding: 6px;
  border-radius: 8px;
  font-size: 13px;
}
.unavailable {
  text-align: center;
  margin: auto;
  line-height: 3;
}
@container (max-width:620px) {
  header {
    padding: 8px 10px;
    gap: 6px;
    min-height: 50px;
  }
  header h1 {
    font-size: 14px;
  }
  header a {
    font-size: 12px;
  }
  .action {
    padding: 4px 6px;
    min-height: 28px;
  }
  select {
    order: 3;
    max-width: 100%;
  }
}
</style>
