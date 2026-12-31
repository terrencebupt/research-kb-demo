<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { roles } from '../../domain/model'
import { useSession } from '../../application/session'
import type { PaperSummary } from '../../application/governance'
import Pager from './Pager.vue'
const props = defineProps<{ rows: PaperSummary[]; global?: boolean; pending?: boolean }>()
const s = useSession()
const state = ref(props.pending ? 'pending' : ''),
  query = ref(''),
  category = ref(''),
  page = ref(1)
function match(r: PaperSummary, filter: string) {
  if (filter === 'mine') return r.assignee === s.role && r.status === '处理中' && !r.orphan
  if (filter === 'pending') return r.pending
  return !filter || r.status === filter
}
const tabs = computed(() =>
  [
    ['', '全部对照'],
    ['pending', '待处理'],
    ['已确认', '已确认'],
    ['无变化', '结果一致'],
  ].map(([value, name]) => ({
    value,
    name,
    count: props.rows.filter((r) => match(r, value)).length,
  })),
)
const filtered = computed(() =>
  props.rows.filter(
    (r) =>
      match(r, state.value) &&
      (!category.value || r.category === category.value) &&
      [r.libraryName, r.title, r.study, r.endpoint, r.issueId, r.pair, r.search]
        .join(' ')
        .toLowerCase()
        .includes(query.value.toLowerCase()),
  ),
)
watch([state, query, category], () => (page.value = 1))
watch(
  () => filtered.value.length,
  (n) => (page.value = Math.min(page.value, Math.max(1, Math.ceil(n / 10)))),
)
</script>
<template>
  <section class="queue stack" aria-label="论文治理记录">
    <div class="fields">
      <h2>论文治理记录</h2>
      <span class="caption" v-if="global">当前可管理的知识库</span>
      <div class="scopes push">
        <button
          v-for="tab in tabs"
          :key="tab.value"
          :aria-pressed="state === tab.value"
          @click="state = tab.value"
        >
          {{ tab.name }} <b>{{ tab.count }}</b>
        </button>
      </div>
    </div>
    <div class="fields filters">
      <input
        class="field"
        type="search"
        v-model.trim="query"
        aria-label="搜索科研任务"
        placeholder="编号、研究、文件或 DOI"
      />
      <select class="field" aria-label="结论差异类型" v-model="category">
        <option value="">全部差异类型</option>
        <option v-for="c in new Set(rows.map((f) => f.category))" :key="c">{{ c }}</option>
      </select>
      <select class="field" aria-label="科研任务状态" v-model="state">
        <option value="">全部状态</option>
        <option value="pending">待处理</option>
        <option value="mine">分派给我</option>
        <option v-for="c in new Set([...rows.map((f) => f.status), '已确认', '无变化'])" :key="c">
          {{ c }}
        </option>
      </select>
      <slot />
    </div>
    <p v-if="!filtered.length" class="hint">
      暂无匹配的治理记录。请检查筛选条件、版本关联、有效期及访问权限。
    </p>
    <div v-else class="grid-scroll">
      <table>
        <thead>
          <tr>
            <th>研究 / 终点</th>
            <th>对比对象</th>
            <th>类型</th>
            <th>状态</th>
            <th>处理人</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in filtered.slice((page - 1) * 10, page * 10)" :key="r.issueId">
            <td>
              <RouterLink :to="r.path" class="text-action subject"
                >{{ r.study }} · {{ r.title }}</RouterLink
              >
              <small>{{ r.issueId }}</small>
            </td>
            <td>
              {{ r.pair }}<small v-if="global">{{ r.libraryName }}</small>
            </td>
            <td>{{ r.category }}</td>
            <td>
              <span
                class="pill"
                :class="{
                  waiting: r.pending,
                  done: r.status === '已确认',
                  same: r.status === '无变化',
                }"
                >{{ r.orphan ? '待改派' : r.status }}</span
              >
            </td>
            <td>{{ r.assignee ? roles[r.assignee] : r.pending ? '未分派' : '—' }}</td>
            <td>
              <RouterLink
                class="text-action"
                :to="r.path"
                :aria-label="'查看详情 ' + r.title + ' ' + r.pair"
                >查看详情</RouterLink
              >
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager
      v-if="filtered.length > 10"
      :total="filtered.length"
      :page="page"
      :size="10"
      @change="page = $event"
    />
  </section>
</template>
<style scoped>
.queue {
  min-width: 0;
  gap: 14px;
}
.fields,
.scopes {
  flex-wrap: wrap;
}
.scopes {
  display: flex;
  gap: 4px;
}
.scopes button {
  padding: 7px 10px;
  border-radius: 7px;
  color: var(--secondary);
  background: transparent;
  font-size: 13px;
}
.scopes button[aria-pressed='true'],
.scopes button:hover {
  background: var(--soft);
  color: var(--blue);
}
.scopes b {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
}
.queue .filters input.field {
  width: 245px;
}
small {
  display: block;
  font-size: 12px;
  margin-top: 4px;
  color: var(--secondary);
}
.queue td {
  white-space: normal;
  overflow-wrap: anywhere;
}
.queue :is(td, th) {
  padding: 11px 12px;
}
.queue .subject {
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
  line-height: 1.5;
}
.queue td:nth-child(n + 3) {
  white-space: nowrap;
}
.queue tr:hover td {
  background: #f9fbff;
}
.queue .waiting {
  color: #99500a;
  background: #fff4e1;
}
.queue .done {
  color: #056653;
  background: #e2f6ee;
}
.queue .same {
  background: #f0f2f5;
  color: #475467;
}
@media (max-width: 850px) {
  .queue .push {
    margin-left: 0;
  }
  .scopes {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .scopes button {
    padding: 6px;
  }
  .queue :is(table, tbody, td) {
    display: block;
    max-width: none;
  }
  .queue thead {
    display: none;
  }
  .queue tr {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    padding: 14px;
    border-bottom: 1px solid var(--line);
    align-items: center;
  }
  .queue tr:last-child {
    border-bottom: 0;
  }
  .queue tr td {
    border: 0;
    padding: 0;
  }
  .queue td:nth-child(-n + 2) {
    grid-column: 1/-1;
  }
  .queue td:nth-child(2),
  .queue td:nth-child(5) {
    color: var(--secondary);
  }
  .queue td:nth-child(even):nth-child(n + 4) {
    text-align: right;
  }
}
</style>
