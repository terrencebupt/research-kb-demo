<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { presetAgentId } from '../../domain/paperSources'
import { registerPaperAgent } from '../../application/service'
import { useRoute } from 'vue-router'
import { useSession } from '../../application/session'
import WorkPage from './WorkPage.vue'
import Chat from './Chat.vue'
const route = useRoute(),
  s = useSession()
const app = computed(() =>
  s.data?.agents.find(
    (a) => a.id === route.params.appId && (a.id !== presetAgentId || a.preset === 'papers'),
  ),
)
const opening = ref(
  route.params.appId === presetAgentId && !app.value && s.data?.evaluation.preset !== 'none',
)
const error = ref('')
onMounted(async () => {
  if (!opening.value || !s.data) return
  try {
    await registerPaperAgent(s.data.context)
    await s.syncAgent()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    opening.value = false
  }
})
const validLibrary = computed(
  () =>
    !('library' in route.query) ||
    (typeof route.query.library === 'string' &&
      app.value?.researchLibraries.includes(route.query.library)),
)
const mode =
  route.params.channelId ?? (route.query.preview ? 'preview' : route.query.sdk ? 'sdk' : 'use')
const channel =
  mode === 'preview' ? '预览' : mode === 'sdk' ? 'SDK' : mode === 'debug' ? '调试' : '站内'
const validAnswer = computed(
  () =>
    !('answer' in route.query) ||
    (typeof route.query.answer === 'string' &&
      !!route.query.answer &&
      app.value?.turns.some(
        (t) =>
          t.answerId === route.query.answer &&
          t.channel === channel &&
          t.user === s.role &&
          t.paper &&
          (!route.query.library || route.query.library === t.paper.library),
      )),
)
const permitted = computed(
  () =>
    app.value &&
    (mode === 'debug'
      ? app.value.edit && app.value.kind !== '对话'
      : app.value.display &&
        (mode === 'use' ||
          (app.value.sdk && (mode === 'sdk' || (mode === 'preview' && app.value.edit))))),
)
</script>
<template>
  <div v-if="opening" class="ag-empty">正在打开科研论文助手…</div>
  <div
    v-else-if="
      !app ||
      (app.preset === 'papers' && s.data?.evaluation.preset === 'none') ||
      (!app.display && mode !== 'debug')
    "
    class="ag-empty"
  >
    {{ error || '应用或渠道不可用。应用未发布、已下线或当前身份无权访问。' }}
    <RouterLink to="/agent" class="text-action">返回智能体</RouterLink>
  </div>
  <div v-else-if="!validAnswer" class="ag-empty" role="alert">
    原回答不可访问。<RouterLink to="/agent" class="text-action">返回智能体</RouterLink>
  </div>
  <div v-else-if="!validLibrary" class="ag-empty">
    绑定已变更、科研库已停用或访问权限不足，请重新选择知识库。<RouterLink
      to="/agent"
      class="text-action"
      >返回智能体</RouterLink
    >
  </div>
  <div
    v-else-if="app?.paperBinding && !app.researchLibraries.length && app.kind === '对话'"
    class="ag-empty"
  >
    科研库已停用或授权范围发生变化，请重新选择知识库。<RouterLink to="/agent" class="text-action"
      >返回智能体</RouterLink
    >
  </div>
  <WorkPage v-else-if="app && permitted && app.kind !== '对话'" :app="app" :channel="channel" />
  <Chat v-else-if="app && permitted" :app="app" :channel="channel" />
  <div v-else class="ag-empty">
    应用或渠道不可用。<RouterLink to="/agent" class="text-action">返回智能体</RouterLink>
  </div>
</template>
