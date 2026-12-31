<script setup lang="ts">
import { computed, ref } from 'vue'
import { bound, type Config } from '../../domain/agents'
import { useSession } from '../../application/session'
import Pager from '../knowledge/Pager.vue'
const props = defineProps<{ published?: string[] }>()
const c = defineModel<Config>({ required: true })
const s = useSession(),
  space = ref(false),
  word = ref(''),
  category = ref(''),
  page = ref(1)
const libraries = computed(() =>
  s.data!.knowledge.libraries.filter((l) => l.state === '使用中' && (!l.research || l.level >= 2)),
)
const active = computed(() =>
  libraries.value.filter((l) => l.research && l.level >= 2 && props.published?.includes(l.id)),
)
const selected = computed(() =>
  libraries.value.filter((l) => l.research && l.level >= 2 && bound(c.value).includes(l.id)),
)
const ids = computed(() => libraries.value.map((l) => l.id))
const filtered = computed(() =>
  libraries.value.filter(
    (l) =>
      (!category.value || l.category === category.value) &&
      l.name.toLowerCase().includes(word.value.trim().toLowerCase()),
  ),
)
</script>
<template>
  <section class="stack">
    <div v-if="active.length || selected.length" class="binding">
      <strong>科研论文助手</strong>
      <span v-for="l in active" :key="'live' + l.id"
        >使用中 · {{ l.name }} · 库修订 {{ l.revision }}</span
      >
      <span v-for="l in selected.filter((l) => !active.includes(l))" :key="l.id"
        >当前配置 · {{ l.name }} · 库修订 {{ l.revision }}</span
      >
      <small v-if="!c.rag">当前配置未开启知识检索</small>
      <small
        v-else-if="
          active.some((l) => !selected.includes(l)) || selected.some((l) => !active.includes(l))
        "
        >绑定有变更，发布后生效。请重新选择调试范围。</small
      >
      <small v-else>仅核验当前授权的发布稿，历史稿用于追溯。</small>
    </div>
    <p role="alert" v-if="bound(c).some((id) => !ids.includes(id))">
      来源已停用或权限不足，请移除失效来源并重新选择。
    </p>
    <div class="fields ag-tools">
      <button :class="{ selected: !space }" @click="space = false">知识库</button
      ><button :class="{ selected: space }" @click="space = true">知识空间</button
      ><button class="text-action ag-push" @click="space ? (c.space = false) : (c.libraries = [])">
        清空
      </button>
    </div>
    <template v-if="!space">
      <div class="ag-pairs">
        <select class="field" v-model="category" aria-label="分类" @change="page = 1">
          <option value="">全部分类</option>
          <option v-for="x in new Set(libraries.map((l) => l.category).filter(Boolean))" :key="x">
            {{ x }}
          </option>
        </select>
        <input class="field" v-model="word" placeholder="搜索知识库" @input="page = 1" />
      </div>
      <label v-for="l in filtered.slice((page - 1) * 6, page * 6)" :key="l.id" class="ag-row fields"
        ><input type="checkbox" v-model="c.libraries" :value="l.id" />{{ l.name
        }}<small class="ag-push">{{
          l.research ? '科研论文 · 仅使用已授权的发布稿' : l.type
        }}</small></label
      >
      <Pager :total="filtered.length" :size="6" v-model="page" />
    </template>
    <label v-else-if="ids.includes('A') && ids.includes('B')"
      ><input type="checkbox" v-model="c.space" />业务知识空间 · 差旅制度库、员工培训资料</label
    >
    <p v-else>暂无可选空间</p>
    <div class="fields">
      有效来源 {{ bound(c).filter((x) => ids.includes(x)).length }}
      <button
        class="ag-tag"
        v-for="id in bound(c)"
        :key="id"
        @click="
          () => {
            c.libraries = c.libraries.filter((i) => i !== id)
            if (['A', 'B'].includes(id)) c.space = false
          }
        "
      >
        {{ libraries.find((l) => l.id === id)?.name ?? '来源已失效' }} ×
      </button>
    </div>
  </section>
</template>
<style scoped>
.binding {
  display: grid;
  gap: 6px;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 14px;
  background: #f8f9ff;
  overflow-wrap: anywhere;
  font-size: 14px;
}
.binding small {
  color: var(--secondary);
}
</style>
