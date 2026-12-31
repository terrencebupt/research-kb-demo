<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { papers } from '../../domain/paperManifest'
import { GitBranch, ExternalLink, RefreshCw, Link2, Unlink } from 'lucide-vue-next'
import { usePapers } from './usePapers'
import type { LibraryView } from '../../domain/knowledge'
import { groupStudies, timeline, type Decision, type Edition } from '../../domain/paperLinks'
import PaperDifference from './PaperDifference.vue'
import { documentAction, useLibrary } from './library'
import PaperEvidence from './PaperEvidence.vue'

const props = defineProps<{ library: LibraryView; item: string; n: number; other?: string }>()
const { base, s } = useLibrary()
const selected = ref(props.other)
const basis = ref('')
const descriptor = (e: Edition) => papers.find((p) => p.fingerprint === e.fingerprint)
const edition = (e: Edition) => descriptor(e)?.edition || e.fields.kind
const usage = (e: Edition) =>
  edition(e).includes('已撤回')
    ? '仅供溯源，不能作为当前结论'
    : e.fields.kind === '撤回声明' || descriptor(e)?.id === 'B.notice.v2'
      ? '撤回声明，仅核验撤回范围'
      : e.fields.kind === '正式版'
        ? '已发表，可用于核对当前结论'
        : '核对历史结果时请注明稿别'
const { shelf, error, load, busy } = usePapers(props)
const filter = ref('')
const findings = computed(
  () =>
    shelf.value?.findings.filter(
      (f) =>
        f.papers.length === 2 &&
        compare.value.length === 2 &&
        f.papers.every((e) => compare.value.includes(e)),
    ) || [],
)
const canReview = computed(() =>
  s.data?.governance.some((g) => g.id === props.library.id && !g.summaryOnly),
)
const editions = computed(() => [...(shelf.value?.editions ?? [])].sort(timeline))
const studies = computed(() => groupStudies(editions.value, shelf.value?.history || []))
const primary = computed(() => editions.value.find((e) => e.id === props.item && e.n === props.n))
const study = computed(() => studies.value.works.find((w) => w.editions.includes(primary.value!)))
const rank = (label: string) =>
  [
    '导入关联',
    '自动关联',
    '人工确认',
    '同组关联',
    '需重新核验',
    '待确认',
    '已解除',
    '未匹配',
  ].indexOf(label)
const peers = computed(() =>
  primary.value
    ? editions.value
        .filter((e) => e !== primary.value)
        .map((e) => ({ e, ...studies.value.relation(primary.value!, e) }))
        .sort((a, b) => rank(a.label) - rank(b.label) || b.similarity - a.similarity)
    : [],
)
const pair = computed(() =>
  selected.value !== undefined
    ? peers.value.find((p) => p.e.id === selected.value)
    : peers.value.find((p) => p.linked || p.candidate || p.review),
)
const compare = computed(() =>
  pair.value && primary.value ? [primary.value, pair.value.e].sort(timeline) : [],
)
const labels = { link: '确认关联', separate: '解除关联', reset: '重新匹配' }
const related = computed(
  () => shelf.value?.findings.filter((f) => f.papers.some((e) => e.id === props.item)) ?? [],
)
const linkHistory = computed(
  () => shelf.value?.history.filter((h) => h.ids.includes(props.item)) ?? [],
)
function select(other: string) {
  selected.value = other
  filter.value = ''
  basis.value = ''
}
watch(
  () => shelf.value?.revision,
  () => {
    basis.value = ''
    filter.value = ''
  },
)
async function decide(decision: Decision) {
  if (!primary.value || !pair.value || !shelf.value || busy.value) return
  busy.value = true
  const item = primary.value.id,
    other = pair.value.e.id
  try {
    const target = props.library,
      revision = shelf.value.revision
    selected.value = other
    if (
      !(await documentAction(
        target,
        { op: 'paperLink', item, other, decision, basis: basis.value },
        revision,
      ))
    )
      error.value = s.notice
  } finally {
    busy.value = false
  }
}
const shared = computed(() => {
  const counts = (e: Edition) =>
    new Set(e.anchors.flatMap((a) => a.excerpt.match(/\b\d{1,4}\/\d{2,5}\b/g) || []))
  if (compare.value.length !== 2) return []
  const right = counts(compare.value[1])
  return [...counts(compare.value[0])].filter((v) => right.has(v)).slice(0, 6)
})
</script>
<template>
  <div class="kb stack shelf">
    <div v-if="error" role="alert" class="line subtle">
      <span class="danger">{{ error }}</span><button class="action" @click="load">刷新</button>
    </div>
    <p v-if="!shelf && !error" class="caption">正在核对发表稿…</p>
    <p v-if="shelf && !primary" role="status">
      文件 v{{ n }} 当前未发布、已变更或无权核验。请在文件历史中检查此修订。
    </p>
    <template v-if="shelf && primary && study">
      <section class="scope">
        <div class="line">
          <h3>{{ descriptor(primary)?.topic || primary.fields.title || '所属研究待核验' }}</h3>
          <span class="caption">可见 {{ study.editions.length }} 份</span>
        </div>
        <ol class="track">
          <li v-for="e in study.editions" :key="e.id" :class="{ active: e === primary }">
            <div class="fields">
              <strong :class="{ danger: edition(e).includes('撤回') }">{{ edition(e) }}</strong>
              <time>{{ e.date || e.fields.year || '日期待核验' }}</time>
              <span class="caption">{{
                e === primary ? '当前文件' : studies.relation(primary, e).label
              }}</span>
            </div>
            <RouterLink
              v-if="e !== primary"
              :to="{ path: base + '/' + e.id + '/preview', query: { v: e.n } }"
              >{{ e.name }} · 文件 v{{ e.n }}</RouterLink
            >
            <span v-else>{{ e.name }} · 文件 v{{ e.n }}</span>
            <small
              >{{ e.fields.venue || '来源待核验' }}
              {{ e.fields.doi ? ' · DOI ' + e.fields.doi : '' }}</small
            >
            <small>{{ usage(e) }}</small>
          </li>
        </ol>
        <div v-if="canReview && related.length" class="stack">
          <h3>关联治理记录</h3>
          <RouterLink
            class="line"
            v-for="f in related"
            :key="f.issueId"
            :to="{ path: base + '/health/issues', query: { view: 'papers', issue: f.issueId } }"
          >
            <span>{{ f.category }} · {{ f.endpoint }}</span
            ><span class="caption">{{ f.status }} ↗</span></RouterLink
          >
        </div>
        <details>
          <summary>关联历史 · {{ linkHistory.length }}</summary>
          <p class="caption" v-if="!linkHistory.length">暂无人工关联操作。自动匹配依据见下方。</p>
          <p v-for="h in linkHistory" :key="h.event" class="caption">
            {{ h.at }} · {{ h.editor }} · {{ labels[h.decision] }} ·
            {{
              h.ids
                .map((id, i) => editions.find((e) => e.id === id)?.name + ' v' + h.revisions[i])
                .join(' / ')
            }}
            {{ h.current ? '' : '· 旧记录' }} {{ h.basis }}
          </p>
        </details>
        <p v-if="selected !== undefined && !pair" role="alert">
          所选对照稿已不可访问，未自动替换。
        </p>
        <div v-if="peers.length">
          <label class="label"
            >对照发表稿<select
              class="field"
              :disabled="!peers.length"
              :value="pair?.e.id || ''"
              @change="select(($event.target as HTMLSelectElement).value)"
            >
              <option disabled value="">
                {{ peers.length ? '请选择其他稿件' : '请再上传一份发表稿' }}
              </option>
              <option v-for="p in peers" :key="p.e.id" :value="p.e.id">
                {{ p.label }} · {{ edition(p.e) }} · {{ p.e.name }} · {{ p.e.fields.title }}
              </option>
            </select></label
          >
        </div>
        <template v-if="pair">
          <div class="review">
            <label v-if="primary.editable && pair.e.editable" class="label"
              >关联依据
              <textarea
                v-model="basis"
                class="field"
                maxlength="300"
                placeholder="请记录核对的出处及判断理由"
                aria-label="关联依据"
              />
            </label>
            <div class="line">
              <strong class="fields"><GitBranch :size="16" />{{ pair.label }}</strong>
              <div v-if="primary.editable && pair.e.editable" class="fields">
                <button
                  v-if="pair.review"
                  :disabled="busy || !basis.trim()"
                  class="plain"
                  @click="decide('reset')"
                >
                  <RefreshCw :size="14" />重新匹配
                </button>
                <button
                  v-if="pair.label !== '已解除'"
                  :disabled="busy || !basis.trim()"
                  class="action"
                  @click="decide('separate')"
                >
                  <Unlink />{{ pair.linked ? '解除关联' : '排除关联' }}
                </button>
                <button
                  v-if="pair.label !== '人工确认'"
                  :disabled="busy || !basis.trim()"
                  class="action primary"
                  @click="decide('link')"
                >
                  <Link2 />{{ pair.linked || pair.candidate ? '确认关联' : '手动关联' }}
                </button>
              </div>
            </div>
            <div class="fields reasons">
              <span v-for="reason in pair.reasons" :key="reason">{{ reason }}</span>
              <a
                v-if="pair.source"
                :href="'https://api.crossref.org/works/' + pair.source"
                target="_blank"
                rel="noopener noreferrer"
                >核验登记 <ExternalLink :size="12"
              /></a>
            </div>
          </div>
        </template>
      </section>
      <details v-if="pair">
        <summary>核对两稿原文与结论</summary>
        <section v-if="findings.length" class="section stack">
          <div class="line">
            <h2>结论核验 · {{ findings.length }} 项</h2>
            <RouterLink
              v-if="canReview"
              class="action"
              :to="{
                path: base + '/health/issues',
                query: { view: 'papers', item: primary.id, other: pair.e.id },
              }"
              >进入冲突治理</RouterLink
            >
          </div>
          <p class="caption">仅展示可核验的对照结果，未提取或未能对齐的其他终点不计作一致。</p>
          <PaperDifference v-for="f in findings" :key="f.stamp" :finding="f" :base="base" />
        </section>
        <p v-else-if="!pair.linked" class="subtle caption">
          尚未关联，仅并排展示原文。确认同稿关系后才会比较结论。
        </p>
        <div class="line">
          <div>
            <h2>双版原文对照</h2>
            <p class="caption">相同事件数可辅助定位。请分别核对研究终点、统计量和置信区间。</p>
          </div>
          <input
            type="search"
            aria-label="筛选两版原文"
            v-model="filter"
            class="field search"
            placeholder="搜索两版原文、页码或统计量"
          />
        </div>
        <div v-if="shared.length" class="chips">
          <span class="caption">两版共有数值</span>
          <button
            v-for="v in shared"
            :key="v"
            :aria-pressed="filter === v"
            @click="filter = filter === v ? '' : v"
          >
            {{ v }}
          </button>
        </div>
        <div class="two">
          <PaperEvidence
            v-for="e in compare"
            :key="e.id"
            :edition="e"
            :filter="filter"
            :base="base"
            :shared="shared"
          />
        </div>
      </details>
      <p v-else-if="peers.length" class="subtle">
        选择同库内另一份发表稿，即可核对版本关系和原文。
      </p>
    </template>
  </div>
</template>
<style scoped>
.kb.shelf {
  display: flex;
  flex-direction: column;
  overflow: visible;
  height: auto;
  gap: 16px;
  overflow-wrap: anywhere;
  font-size: 14px;
}
.scope,
.scope > * {
  min-width: 0;
}
h3,
p {
  margin: 0;
}
.track li small {
  color: var(--muted);
  font-size: 12px;
}
.track li.active {
  background: var(--aside);
  border-radius: 8px;
}
.track li {
  padding-block: 10px;
}
.shelf summary {
  font-weight: 500;
  color: var(--accent);
  padding: 8px 0;
}
.shelf .two {
  grid-template-columns: minmax(0, 1fr);
}
.review textarea {
  width: 100%;
  height: 62px;
  padding: 8px;
  resize: vertical;
}
.scope,
.review {
  display: grid;
  gap: 14px;
}
.shelf .line,
.shelf .fields {
  flex-wrap: wrap;
}
.scope select {
  width: 100%;
  text-overflow: ellipsis;
}
.track {
  margin: 0;
  padding: 0;
  list-style: none;
}
.track li {
  display: grid;
  gap: 5px;
  position: relative;
  padding: 6px 0 6px 22px;
  font-size: 13px;
}
.track li::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--kb-accent);
  position: absolute;
  left: 2px;
}
.track li:not(:last-child)::after {
  content: '';
  position: absolute;
  top: calc(50% + 6px);
  height: calc(100% - 12px);
  left: 5px;
  border-left: 2px solid var(--line);
}
.track time {
  width: 88px;
  font-variant-numeric: tabular-nums;
}
.track li > :not(.cut) {
  flex-shrink: 0;
}
.track a,
.reasons a {
  color: var(--kb-accent);
}
.review {
  border-top: 1px solid var(--line);
  padding-top: 14px;
  gap: 9px;
}
.reasons {
  font-size: 13px;
  color: var(--secondary);
  line-height: 1.6;
}
.reasons span:not(:first-child) {
  border-left: 1px solid var(--line);
  padding-left: 10px;
}
summary {
  cursor: pointer;
}
.search {
  width: min(100%, 265px);
}
@media (max-width: 1000px) {
  .shelf .two {
    grid-template-columns: minmax(0, 1fr);
  }
  .track li {
    flex-wrap: wrap;
  }
}
</style>
