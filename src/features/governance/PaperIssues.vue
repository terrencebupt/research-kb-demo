<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { roles, type Role } from '../../domain/model'
import type { Verdict } from '../../domain/paperConflicts'
import type { Finding } from '../../application/paperConflicts'
import type { LibraryView } from '../../domain/knowledge'
import { useLibrary, documentAction } from '../knowledge/library'
import PaperDifference from '../knowledge/PaperDifference.vue'
import { paperSummary } from '../../application/governance'
import type { paperShelf } from '../../application/paperLinks'
type Shelf = Awaited<ReturnType<typeof paperShelf>>
const props = defineProps<{
  issueId: string
  library: LibraryView
  findings: Finding[]
  revision: number
  archive: Shelf['archive']
  history: Shelf['history']
}>()
const { base, s } = useLibrary()
const linked = ref<string[]>([])
let request = 0
watch(
  () => [props.issueId, props.library.id, s.data?.context, s.data?.knowledge.accessRevision],
  async () => {
    const token = ++request
    linked.value = []
    if (!s.data || !['a', 'editor'].includes(s.role)) return
    const ctx = s.data.context
    try {
      const { issueBoard } = await import('../../application/issues')
      const board = await issueBoard(ctx, '', undefined, { library: props.library.id })
      if (token === request)
        linked.value = board.rows.filter((r) => r.governanceId === props.issueId).map((r) => r.id)
    } catch {
      /* Evaluation access is independent of knowledge review. */
    }
  },
  { immediate: true },
)
const note = ref(''),
  person = ref<Role>(),
  failure = ref('')
const selected = computed(() => props.findings.find((f) => f.issueId === props.issueId))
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
  props.archive.filter((event) => !!event.issueId && event.issueId === props.issueId),
)
const list = computed(() => base.value + '/health/issues?type=论文复核')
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
  <section class="stack" v-if="selected && summary">
    <div class="fields filters">
      <h2>{{ summary.study }} · {{ summary.title }}</h2>
      <span class="pill">{{ summary.workflow }}</span>
      <span class="caption"
        >复核结论　<strong>{{ summary.conclusion }}</strong></span
      >
      <span class="caption"
        >处理人　{{
          summary.assignee ? roles[summary.assignee] : summary.pending ? '未分派' : '—'
        }}</span
      >
      <RouterLink
        class="text-action push"
        :to="{
          path: base + '/' + selected.papers[0].id + '/preview',
          query: { relations: '1', v: selected.papers[0].n, other: selected.papers[1]?.id },
        }"
        >查看版本关系 →</RouterLink
      >
    </div>
    <p class="caption">{{ selected.issueId }} · {{ summary.pair }}</p>
    <div v-if="linked.length" class="fields filters">
      <span class="caption">关联评测问题</span>
      <RouterLink
        v-for="id in linked"
        :key="id"
        class="text-action"
        :to="{ path: '/operation/evaluations/issues', query: { library: library.id, id } }"
        >{{ id.slice(0, 8) }} ↗</RouterLink
      >
    </div>
    <div class="hint" v-if="notice">
      撤回只适用于带标记的稿件，声明与统计差异分别核验。
      <RouterLink class="text-action" :to="list + '&issue=' + notice.issueId"
        >核对撤回声明 →</RouterLink
      >
    </div>
    <PaperDifference review :finding="selected" :base="base" />
    <p class="hint">
      <strong>影响范围</strong>　{{
        selected.restricted
          ? '撤回限制始终有效，标记误报也不能恢复作为当前证据。'
          : '复核仅影响后续问答的证据判断。'
      }}
      不改变文件准入、历史回答或评测得分。
    </p>
    <div v-if="selected.orphan" class="hint">
      原处理人已失去相关稿件的编辑权限，请管理者重新分派。
    </div>
    <template v-if="selected.actions.length">
      <h2>复核处理</h2>
      <p class="caption" v-if="selected.status === '待验收'">
        请核对下方提交记录。退回时请说明需补充的依据。
      </p>
      <p class="caption" v-if="selected.actions.includes('标记误报')">
        {{
          selected.actions.includes('确认问题') ? '确认问题后进入待分派。' : ''
        }}确认差异、标记误报或裁定证据不足将关闭当前工单。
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
      <h2>处理历史</h2>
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
          }}{{ event.current ? '' : '（旧依据）' }} · {{ event.basis || '依据未记录' }}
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
        <p>{{ event.workflow || '流程状态未记录' }} · {{ event.note }}</p>
      </div>
    </section>
  </section>
  <details class="box" v-if="archived.length">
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
