<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { roles, type Role } from '../../domain/model'
import { pendingStatus, type Verdict } from '../../domain/paperConflicts'
import type { Finding } from '../../application/paperConflicts'
import type { LibraryView } from '../../domain/knowledge'
import { useLibrary, documentAction } from '../knowledge/library'
import PaperDifference from '../knowledge/PaperDifference.vue'
const props = defineProps<{ library: LibraryView; findings: Finding[]; revision: number }>()
const { base, s } = useLibrary(),
  route = useRoute(),
  router = useRouter()
const state = ref(''),
  query = ref(''),
  category = ref(''),
  active = ref(''),
  note = ref(''),
  person = ref<Role>(),
  failure = ref('')
const pair = computed(() => route.query.item && route.query.other)
const filtered = computed(() =>
  props.findings.filter(
    (f) =>
      (!pair.value ||
        [route.query.item, route.query.other].every((id) => f.papers.some((e) => e.id === id))) &&
      (!category.value || f.category === category.value) &&
      (!state.value ||
        (state.value === 'mine'
          ? f.assignee === s.role && pendingStatus(f.status)
          : state.value === 'pending'
            ? pendingStatus(f.status)
            : state.value === f.status)) &&
      (!query.value ||
        [f.endpoint, ...f.papers.flatMap((e) => [e.name, e.fields.title, e.fields.doi])]
          .join(' ')
          .toLowerCase()
          .includes(query.value.toLowerCase())),
  ),
)
const selected = computed(
  () =>
    filtered.value.find((f) => f.stamp === active.value) ??
    filtered.value.find(
      (f) =>
        f.papers[0].id === route.query.focus &&
        f.papers[1]?.id === route.query.peer &&
        f.endpoint === route.query.endpoint &&
        f.left?.arm === route.query.arm,
    ) ??
    filtered.value[0],
)
function choose(f: Finding) {
  active.value = f.stamp
  void router.replace({
    query: {
      ...route.query,
      focus: f.papers[0].id,
      peer: f.papers[1]?.id,
      endpoint: f.endpoint,
      arm: f.left?.arm,
    },
  })
}
watch(
  () => selected.value?.stamp,
  () => {
    note.value = ''
    person.value = undefined
    failure.value = ''
  },
)
async function act(x: Verdict) {
  const f = selected.value
  if (!f) return
  failure.value = ''
  if (!note.value.trim()) {
    failure.value = '请填写复核说明'
    return
  }
  if (x === '分派' && !person.value) {
    failure.value = '请选择处理人'
    return
  }
  const ok = await documentAction(
    props.library,
    {
      op: 'paperReview',
      item: f.papers[0].id,
      stamp: f.stamp,
      action: x,
      note: note.value,
      assignee: person.value,
    },
    props.revision,
  )
  if (!ok) failure.value = s.notice
  else {
    note.value = ''
    person.value = undefined
  }
}
</script>
<template>
  <div class="fields filters">
    <input
      class="field"
      type="search"
      v-model.trim="query"
      aria-label="搜索科研任务"
      placeholder="文件、题名或 DOI"
    />
    <select class="field" aria-label="结论差异类型" v-model="category">
      <option value="">全部差异类型</option>
      <option v-for="c in new Set(findings.map((f) => f.category))" :key="c">{{ c }}</option>
    </select>
    <select class="field" aria-label="科研任务状态" v-model="state">
      <option value="">全部状态</option>
      <option value="pending">待处理</option>
      <option value="mine">分派给我</option>
      <option v-for="c in new Set(findings.map((f) => f.status))" :key="c">{{ c }}</option>
    </select>
    <RouterLink v-if="pair" class="text-action" :to="base + '/health/issues?view=papers'"
      >清除版本限定</RouterLink
    >
    <RouterLink class="text-action push" :to="base + '/papers'">论文版本 →</RouterLink>
  </div>
  <p v-if="!filtered.length" class="hint">
    暂无匹配的科研任务。请检查筛选条件、版本关联、有效期及访问权限。
  </p>
  <div v-else class="grid-scroll">
    <table>
      <thead>
        <tr>
          <th>差异类型</th>
          <th>核验对象</th>
          <th>研究终点</th>
          <th>状态</th>
          <th>处理人</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="f in filtered" :key="f.stamp" :class="{ chosen: selected === f }">
          <td>
            <button class="text-action" @click="choose(f)">{{ f.category }}</button>
          </td>
          <td>{{ f.papers.map((e) => e.name).join(' / ') }}</td>
          <td>{{ f.endpoint }}</td>
          <td>
            <span class="pill">{{ f.status }}</span>
          </td>
          <td>{{ f.assignee ? roles[f.assignee] : '—' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <section class="box stack" v-if="selected">
    <div class="fields">
      <h2>证据核验</h2>
      <RouterLink
        class="text-action push"
        :to="{
          path: base + '/papers',
          query: { item: selected.papers[0].id, other: selected.papers[1]?.id },
        }"
        >查看版本关系 →</RouterLink
      >
    </div>
    <PaperDifference :finding="selected" :base="base" />
    <template v-if="selected.actions.length">
      <textarea
        class="field"
        placeholder="填写判定依据、处理意见或退回原因"
        aria-label="复核说明"
        rows="2"
        maxlength="500"
        v-model="note"
      />
      <div class="fields filters">
        <button
          v-for="x in selected.actions.filter((a) => a !== '分派')"
          :key="x"
          :disabled="s.busy"
          class="action"
          :class="{ solid: x === '确认差异' || x === '提交复核' }"
          @click="act(x)"
        >
          {{ x }}
        </button>
        <template v-if="selected.actions.includes('分派')">
          <select v-model="person" class="field push" aria-label="科研处理人">
            <option :value="undefined">选择处理人</option>
            <option v-for="role in selected.people" :key="role" :value="role">
              {{ roles[role] }}
            </option>
          </select>
          <button class="action" :disabled="s.busy" @click="act('分派')">分派</button>
        </template>
      </div>
      <p class="danger" role="alert" v-if="failure">{{ failure }}</p>
    </template>
    <details v-if="selected.log.length">
      <summary>复核记录 · {{ selected.log.length }}</summary>
      <p class="caption" v-for="(event, i) in selected.log" :key="i">
        {{ event.at }}　{{ roles[event.actor] }}　{{ event.action }}
        {{ event.assignee ? roles[event.assignee] : '' }}　{{ event.note }}
      </p>
    </details>
  </section>
</template>
<style scoped>
.filters {
  flex-wrap: wrap;
}
.gov tr.chosen td {
  background: var(--tint);
}
textarea.field {
  width: 100%;
  height: 66px;
}
details {
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
}
</style>
