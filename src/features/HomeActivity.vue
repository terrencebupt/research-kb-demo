<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { ChevronRight } from 'lucide-vue-next'
import { homeTasks, recentEvaluations } from '../app/evaluationRoutes'
import { useSession } from '../application/session'
import { inScope } from '../domain/workbench'
import { useBoard } from './workbench/board'
import BoardLayers from './workbench/BoardLayers.vue'
import { usePersonal } from './personal/usePersonal'

const props = defineProps<{ workbench: boolean; evaluations: boolean }>()
const s = useSession()
const { t, time } = usePersonal()
const board = useBoard()
const groups = computed(() => [
  {
    name: t('我的待办', 'My tasks'),
    scope: 'pending',
    rows: board.list('我的待办'),
    empty: t('暂无待办', 'No pending tasks'),
  },
  {
    name: t('最近处理', 'Recently processed'),
    scope: 'processed',
    rows: board.data.value.todos.filter((r) => inScope(r.task!, s.role, 'processed')),
    empty: t('暂无处理记录', 'No processed tasks'),
  },
])
const recent = shallowRef<ReturnType<typeof recentEvaluations>>()
const failed = shallowRef(false)
let lastScope = ''
watch(
  () => props.evaluations && s.data,
  async (snapshot, _, onCleanup) => {
    const scope = snapshot
      ? JSON.stringify([
          snapshot.context,
          snapshot.knowledge.accessRevision,
          snapshot.evaluation,
          snapshot.knowledge.libraries.map((l) => [l.id, l.level, l.revision, l.state]),
          snapshot.agents.map((a) => [a.id, a.level, a.version]),
        ])
      : ''
    if (!snapshot || scope !== lastScope) recent.value = undefined
    lastScope = scope
    failed.value = false
    if (!snapshot) return
    let active = true
    onCleanup(() => {
      active = false
    })
    try {
      const { workspace } = await import('../application/evaluations')
      if (!active) return
      const result = await workspace(snapshot.context)
      if (active) recent.value = recentEvaluations(result)
    } catch {
      if (active) {
        recent.value = undefined
        failed.value = true
      }
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="activity">
    <template v-if="workbench">
      <section v-for="group in groups" :key="group.scope" :aria-label="group.name">
        <div class="top">
          <h3>
            {{ group.name }} <span v-if="group.scope === 'pending'">{{ group.rows.length }}</span>
          </h3>
          <RouterLink :to="{ path: board.path(0), query: { scope: group.scope } }" class="more"
            >{{ t('查看全部', 'View all') }}<ChevronRight :size="14"
          /></RouterLink>
        </div>
        <p v-if="!group.rows.length" class="caption">{{ group.empty }}</p>
        <button
          v-for="row in group.rows.slice(0, 3)"
          :key="row.key"
          class="entry"
          @click="board.open(row)"
        >
          <span class="cut" :title="row.title">{{ row.title }}</span>
          <small class="cut"
            >{{ row.task?.paperState ? t('论文复核', 'Paper review') : row.task?.status }} ·
            {{ row.at }}</small
          >
        </button>
      </section>
      <BoardLayers :tools="board" />
    </template>
    <section v-if="evaluations" :aria-label="t('最近评测', 'Recent evaluations')">
      <div class="top">
        <h3>{{ t('最近评测', 'Recent evaluations') }}</h3>
        <RouterLink
          class="more"
          :to="homeTasks"
          :aria-label="t('进入评测中心', 'Open evaluation center')"
          >{{ t('评测中心') }}<ChevronRight :size="14"
        /></RouterLink>
      </div>
      <p v-if="failed" class="caption">
        {{ t('暂时无法读取任务，请进入评测中心重试。', 'Open the evaluation center to retry.') }}
      </p>
      <p v-else-if="!recent" class="caption">
        {{ t('正在读取评测任务…', 'Loading evaluations…') }}
      </p>
      <p v-else-if="!recent.length" class="caption">
        {{
          t(
            '暂无评测任务，可前往评测中心创建。',
            'No tasks yet. Create one in the evaluation center.',
          )
        }}
      </p>
      <RouterLink v-for="item in recent" :key="item.id" class="entry" :to="item.to">
        <span class="cut" :title="item.name">{{ item.name }}</span>
        <small>{{ item.status }} · {{ time(item.started) }}</small>
      </RouterLink>
    </section>
  </div>
</template>

<style scoped>
.activity {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(288px, 100%), 1fr));
  gap: 14px;
  margin-top: 28px;
}
section {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--row-radius);
  padding: 16px 18px 10px;
}
.top,
.more {
  display: flex;
  align-items: center;
  gap: 4px;
}
.top {
  justify-content: space-between;
  margin-bottom: 6px;
  flex-wrap: wrap;
}
h3 {
  font-size: 15px;
  font-weight: 600;
}
h3 span {
  font: var(--caption);
  background: var(--subtle);
  padding: 1px 6px;
  border-radius: 10px;
  color: var(--accent);
}
.more {
  color: var(--accent);
  font: var(--caption);
  min-height: 28px;
}
.entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 3px;
  padding: 10px 0;
  width: 100%;
  text-align: left;
}
.entry + .entry {
  border-top: 1px solid var(--line);
}
.entry:hover span,
.more:hover {
  color: var(--accent);
  text-decoration: underline;
}
small,
.caption {
  font: var(--caption);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.caption {
  padding: 14px 0;
}
</style>
