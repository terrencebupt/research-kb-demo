<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { roles, type Role } from '../../domain/model'
import type { Verdict } from '../../domain/paperConflicts'
import type { Finding } from '../../application/paperConflicts'
import type { LibraryView } from '../../domain/knowledge'
import { useLibrary, documentAction } from '../knowledge/library'
import PaperDifference from '../knowledge/PaperDifference.vue'
import PaperQueue from './PaperQueue.vue'
import { paperSummary } from '../../application/governance'
import type { paperShelf } from '../../application/paperLinks'
type Shelf = Awaited<ReturnType<typeof paperShelf>>
const props = defineProps<{
  library: LibraryView
  findings: Finding[]
  revision: number
  archive: Shelf['archive']
  history: Shelf['history']
}>()
const { base, s } = useLibrary(),
  route = useRoute()
const note = ref(''),
  person = ref<Role>(),
  failure = ref('')
const pair = computed(() => route.query.item && route.query.other)
const rows = computed(() =>
  props.findings
    .filter(
      (f) =>
        !pair.value ||
        [route.query.item, route.query.other].every((id) => f.papers.some((e) => e.id === id)),
    )
    .map((f) => paperSummary(props.library.id, props.library.name, f)),
)
const detail = computed(() => route.query.issue !== undefined || !!route.query.focus)
const selected = computed(() =>
  props.findings.find((f) =>
    route.query.issue !== undefined
      ? f.issueId === route.query.issue
      : f.papers[0].id === route.query.focus &&
        f.papers[1]?.id === route.query.peer &&
        f.endpoint === route.query.endpoint &&
        f.left?.arm === route.query.arm,
  ),
)
const summary = computed(
  () => selected.value && paperSummary(props.library.id, props.library.name, selected.value),
)
const notice = computed(() =>
  props.findings.find(
    (f) =>
      f.category === '撤回声明' &&
      f !== selected.value &&
      f.papers.some((e) => selected.value?.papers.some((p) => p.id === e.id)),
  ),
)
const associations = computed(() =>
  props.history.filter((h) => h.ids.every((id) => selected.value?.papers.some((e) => e.id === id))),
)
const archived = computed(() =>
  props.archive.filter(
    (event) =>
      !detail.value ||
      (!!event.issueId && event.issueId === (selected.value?.issueId ?? route.query.issue)),
  ),
)
const list = computed(() => base.value + '/health/issues?view=papers')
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
      issueId: f.issueId,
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
  <PaperQueue v-if="!detail" :rows="rows" :pending="route.query.state === 'pending'">
    <RouterLink v-if="pair" class="text-action" :to="list">清除版本限定</RouterLink>
    <RouterLink class="text-action push" :to="base + '/papers'">论文版本 →</RouterLink>
  </PaperQueue>
  <div v-else class="fields filters">
    <RouterLink class="text-action" :to="list">← 治理记录</RouterLink>
    <span class="caption">{{ library.name }}</span>
    <span v-if="selected" class="caption">{{ selected.issueId }}</span>
  </div>
  <p v-if="detail && !selected" class="hint" role="alert">
    当前问题已失效或无访问权限，请重新检查版本关系及稿件权限。
  </p>
  <section class="box stack" v-if="selected && summary">
    <div class="fields filters">
      <h2>{{ summary.study }} · {{ summary.title }}</h2>
      <span class="pill">{{ selected.status }}</span>
      <span class="caption"
        >处理人　{{
          summary.assignee ? roles[summary.assignee] : summary.pending ? '未分派' : '—'
        }}</span
      >
      <RouterLink
        class="text-action push"
        :to="{
          path: base + '/papers',
          query: { item: selected.papers[0].id, other: selected.papers[1]?.id },
        }"
        >查看版本关系 →</RouterLink
      >
    </div>
    <div class="hint" v-if="notice">
      撤回只适用于带标记的稿件，声明与统计差异分别核验。
      <RouterLink class="text-action" :to="list + '&issue=' + notice.issueId"
        >核对撤回声明 →</RouterLink
      >
    </div>
    <PaperDifference :finding="selected" :base="base" />
    <div v-if="selected.orphan" class="hint">
      原处理人已失去相关稿件的编辑权限，请管理者重新分派。
    </div>
    <template v-if="selected.actions.length">
      <h2>复核处理</h2>
      <p class="caption" v-if="selected.status === '待验收'">
        请核对下方提交记录。退回时请说明需补充的依据。
      </p>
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

    <section class="timeline">
      <h2>处理时间线</h2>
      <div>
        <strong>稿件关系 · {{ selected.source }}</strong
        >　{{ summary.pair }}
        <p v-for="(event, i) in associations" :key="i" class="caption">
          {{ event.at.replace('T', ' ') }}　{{ event.editor }} ·
          {{
            event.decision === 'link'
              ? '确认关联'
              : event.decision === 'separate'
                ? '解除关联'
                : '恢复自动识别'
          }}{{ event.current ? '' : '（旧依据）' }}
        </p>
      </div>
      <div>
        <strong>系统检测 · {{ selected.category }}</strong
        >　{{
          selected.category === '结果一致' ? '一致性记录，无需处理' : '依据当前有效稿件自动比对'
        }}
      </div>
      <div v-for="(event, i) in [...selected.log].reverse()" :key="i">
        <strong>{{ roles[event.actor] }} · {{ event.action }}</strong>
        <span v-if="event.assignee && ['分派', '退回'].includes(event.action)">
          → {{ roles[event.assignee] }}</span
        >
        <time>{{ event.at.replace('T', ' ') }}</time>
        <p>{{ event.note }}</p>
      </div>
    </section>
  </section>
  <details class="box" v-if="archived.length && !pair">
    <summary>历史复核记录 · {{ archived.length }} 条（旧依据，不参与当前判定）</summary>
    <p v-for="(event, i) in archived" :key="i">
      {{ event.issueId }}　{{ event.endpoint }}　{{ event.category }}　{{
        event.documents.join(' / ')
      }}<br />
      {{ event.at.replace('T', ' ') }}　{{ roles[event.actor] }} · {{ event.action
      }}<span v-if="event.assignee && ['分派', '退回'].includes(event.action)">
        → {{ roles[event.assignee] }}</span
      >　{{ event.note }}
    </p>
  </details>
</template>
<style scoped>
.filters {
  flex-wrap: wrap;
}
h2 {
  overflow-wrap: anywhere;
}
.timeline {
  border-top: 1px solid var(--line);
  padding-top: 16px;
  font-size: 13px;
}
.timeline h2 {
  margin-bottom: 16px;
}
.timeline div {
  margin-left: 6px;
  padding: 0 0 15px 18px;
  border-left: 1px solid var(--line);
  position: relative;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.timeline div::before {
  content: '';
  position: absolute;
  left: -5px;
  top: 6px;
  width: 9px;
  height: 9px;
  background: var(--blue);
  border-radius: 50%;
}
.timeline div:last-child {
  padding-bottom: 0;
  border-color: transparent;
}
time {
  color: var(--secondary);
  margin-left: 12px;
  white-space: nowrap;
}
details p {
  margin-top: 12px;
  line-height: 1.7;
  font-size: 13px;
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
