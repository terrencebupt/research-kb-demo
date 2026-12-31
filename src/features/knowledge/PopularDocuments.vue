<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { itemPath, type Item } from '../../domain/knowledge'
import StatePanel from '../../ui/StatePanel.vue'
const props = defineProps<{ research?: boolean; docs: Item[]; limit: number; libraryId: string }>()
const query = ref(''),
  page = ref(1)
const recent = ref(!!props.research)
watch(recent, () => (page.value = 1))
const ranked = computed(() =>
  props.docs
    .filter(
      (i) =>
        (recent.value || i.views) &&
        i.name.toLowerCase().includes(query.value.trim().toLowerCase()),
    )
    .sort((a, b) =>
      recent.value
        ? (b.versions?.at(-1)?.at || b.updated).localeCompare(a.versions?.at(-1)?.at || a.updated)
        : b.views - a.views,
    ),
)
const pages = computed(() => Math.ceil(ranked.value.length / props.limit))
const offset = computed(() => (page.value - 1) * props.limit)
watch(query, () => (page.value = 1))
watch(pages, (n) => (page.value = Math.min(page.value, Math.max(1, n))))
</script>
<template>
  <div v-if="research" class="fields">
    <button class="text-action" :aria-pressed="recent" @click="recent = true">最近更新</button>
    <button class="text-action" :aria-pressed="!recent" @click="recent = false">按阅读量</button>
  </div>
  <input
    type="search"
    class="field"
    v-model="query"
    :placeholder="recent ? '搜索最近更新' : '搜索热门文档'"
    :aria-label="recent ? '搜索最近更新' : '搜索热门文档'"
  />
  <RouterLink
    class="rank"
    v-for="(item, n) in ranked.slice(offset, offset + limit)"
    :key="item.id"
    :to="itemPath(libraryId, item)"
    ><span class="tag">{{ offset + n + 1 }}</span
    ><span class="cut"
      >{{ item.name
      }}<small class="caption"
        >{{ item.author }} · {{ recent ? '最近更新' : '最近查看' }} {{ item.updated }}</small
      ></span
    ><span class="caption">{{ recent ? item.process : item.views + ' 次' }}</span></RouterLink
  >

  <div v-if="pages > 1" class="fields caption">
    <button class="plain" :disabled="page === 1" @click="page--">上一页</button>
    {{ page }} / {{ pages }}
    <button class="plain" :disabled="page >= pages" @click="page++">下一页</button>
  </div>
  <StatePanel
    v-if="!ranked.length"
    :text="query ? '没有匹配的文档' : recent ? '暂无更新' : '暂无热门文档'"
  />
</template>
<style scoped>
.rank {
  display: grid;
  grid-template-columns: 25px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
}
.rank small {
  display: block;
}
</style>
