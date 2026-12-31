<script setup lang="ts">
// Compatibility resolver only. Conversations belong to ChatPage.
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '../../application/session'
import { presetAgentId } from '../../domain/paperSources'
import { chatPath, send } from '../agent/shared'
const session = useSession(),
  route = useRoute(),
  router = useRouter()
const requested = route.query.library
const installed = computed(() => session.data?.installation?.library)
const library = computed(() =>
  session.data?.knowledge.libraries.find((l) => l.id === requested && l.research),
)
const apps = computed(
  () =>
    session.data?.agents.filter(
      (a) => a.display && a.researchLibraries.includes(library.value?.id ?? ''),
    ) ?? [],
)
const available = computed(() => library.value?.state === '使用中' && library.value.level >= 2)
const manage = computed(() => available.value && library.value!.level >= 5)
const target = (id: string) => ({ path: chatPath(id), query: route.query })
watch(
  () => {
    if (!('library' in route.query)) {
      if (installed.value && !route.query.answer)
        return { path: route.path, query: { ...route.query, library: installed.value } }
      return target(presetAgentId)
    }
    if (!available.value) return
    if (apps.value.length === 1) return target(apps.value[0].id)
  },
  (to) => {
    if (to) void router.replace(to)
  },
  { immediate: true },
)
async function create() {
  if (!manage.value || !library.value || session.busy) return
  await send({ op: 'paperAssistant', id: crypto.randomUUID(), library: library.value.id })
}
</script>
<template>
  <section class="ag ag-empty stack">
    <template v-if="!('library' in route.query)">正在打开科研论文助手…</template>
    <template v-else>
      <p v-if="!library || library.level < 2">当前身份无权使用该科研库，或知识库已不可用。</p>
      <p v-else-if="!available">该科研知识库{{ library.state }}，请联系知识库管理员。</p>
      <template v-else-if="apps.length === 1">正在打开科研助手…</template>
      <template v-else-if="apps.length > 1">
        <h2>选择已绑定的智能体</h2>
        <RouterLink class="action" v-for="app in apps" :key="app.id" :to="target(app.id)"
          >{{ app.display?.name }} · a{{ app.version }} · {{ app.id.slice(0, 8) }}</RouterLink
        >
      </template>
      <template v-else>
        <p>该库暂无可用的已发布智能体。应用可能已下线或尚未授权，请联系应用负责人。</p>
        <button
          v-if="manage && ['a', 'b', 'editor'].includes(session.role)"
          class="action solid"
          :disabled="session.busy"
          @click="create"
        >
          创建私有科研助手
        </button>
      </template>
      <RouterLink class="text-action" to="/agent">返回智能体</RouterLink>
      <RouterLink
        v-if="session.data?.evaluation.preset !== 'none'"
        class="text-action"
        :to="chatPath(presetAgentId)"
        >查阅历史示范摘录</RouterLink
      >
    </template>
  </section>
</template>
