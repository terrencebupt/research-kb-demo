<script setup lang="ts">
// Compatibility for saved case links. Resolve only the requested library and object.
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '../../application/session'
import { available, itemPath } from '../../domain/knowledge'
import StatePanel from '../../ui/StatePanel.vue'
const route = useRoute(),
  router = useRouter(),
  s = useSession()
const target = computed(() => {
  const { library, item } = route.query
  if (!s.data || Object.keys(route.query).some((key) => !['library', 'item'].includes(key)))
    return undefined
  if (library === undefined && item === undefined) return '/knowledge'
  if (typeof library !== 'string' || !library) return undefined
  const lib = s.data.knowledge.libraries.find(
    (l) => l.id === library && l.research && l.level >= 2 && l.state === '使用中',
  )
  if (!lib) return undefined
  if (item === undefined) return '/knowledge/' + encodeURIComponent(lib.id) + '/0/folder'
  const file = lib.items.find((i) => i.id === item && i.kind === 'file' && available(lib, i))
  return file ? itemPath(lib.id, file) : undefined
})
watch(
  target,
  (path) => {
    if (path) void router.replace({ path, state: { focusPublic: path === '/knowledge' } })
  },
  { immediate: true },
)
</script>
<template>
  <StatePanel v-if="!target" text="资料暂不可访问"
    ><RouterLink class="text-action" to="/knowledge">返回知识库</RouterLink></StatePanel
  >
</template>
