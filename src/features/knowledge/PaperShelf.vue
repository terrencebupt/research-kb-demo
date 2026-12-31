<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { GitBranch, Upload, ExternalLink, RefreshCw, Link2, Unlink } from 'lucide-vue-next'
import { usePapers } from './usePapers'
import type { LibraryView } from '../../domain/knowledge'
import { groupStudies, timeline, type Decision, type Edition } from '../../domain/paperLinks'
import PaperDifference from './PaperDifference.vue'
import { documentAction, useLibrary } from './library'
import PaperEvidence from './PaperEvidence.vue'

const props = defineProps<{ library: LibraryView }>()
const route = useRoute(),
  router = useRouter(),
  { base, s } = useLibrary()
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
const primary = computed(() =>
  route.query.item ? editions.value.find((e) => e.id === route.query.item) : editions.value[0],
)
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
  route.query.other ? peers.value.find((p) => p.e.id === route.query.other) : peers.value[0],
)
const compare = computed(() =>
  pair.value && primary.value ? [primary.value, pair.value.e].sort(timeline) : [],
)
const history = computed(
  () =>
    shelf.value?.history.filter(
      (h) => compare.value.length === 2 && compare.value.every((e) => h.ids.includes(e.id)),
    ) || [],
)
const labels = { link: '确认关联', separate: '解除关联', reset: '重新匹配' }
function select(item?: string, other?: string) {
  filter.value = ''
  void router.replace({ query: { item, other } })
}
async function decide(decision: Decision) {
  if (!primary.value || !pair.value || !shelf.value || busy.value) return
  busy.value = true
  const item = primary.value.id,
    other = pair.value.e.id
  try {
    const target = props.library,
      revision = shelf.value.revision
    await router.replace({ query: { item, other } })
    if (!(await documentAction(target, { op: 'paperLink', item, other, decision }, revision)))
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
  <div class="inner stack shelf">
    <div class="line">
      <div>
        <h1>论文版本</h1>
        <p class="caption">仅展示可访问、已发布且在有效期内的论文。文件更新沿用原文档的修订号。</p>
      </div>
      <RouterLink
        v-if="library.level >= 5"
        class="action push"
        :to="{
          path: base + '/debug',
          query: { mode: 'papers', work: route.query.item ? study?.id : undefined },
        }"
        >科研问答</RouterLink
      >
      <RouterLink v-if="canReview" class="action" :to="base + '/health/issues?view=papers'"
        >冲突治理</RouterLink
      >
      <button
        v-if="library.level >= 4"
        class="action primary"
        @click="router.push({ path: base + '/0/folder', state: { upload: true } })"
      >
        <Upload />上传论文
      </button>
    </div>
    <div v-if="error" role="alert" class="line subtle">
      <span class="danger">{{ error }}</span><button class="action" @click="load">刷新</button>
    </div>
    <p v-if="!shelf && !error" class="caption">正在核对发表稿…</p>
    <div v-if="shelf && !primary" class="section stack">
      <h2>{{ route.query.item ? '所选发表稿暂不可用' : '尚无可用的发表稿' }}</h2>
      <p class="muted">将预印本和正式版分别上传为两个文档。已上传的 PDF 可在「论文解析」中补录。</p>
      <div class="fields">
        <button v-if="editions.length" class="action" @click="select()">查看其他论文</button>
        <RouterLink class="action" :to="base + '/0/folder'">查看文档</RouterLink>
        <RouterLink class="action" to="/knowledge/research">查看公开案例及原件来源</RouterLink>
      </div>
    </div>
    <template v-if="shelf && primary && study">
      <section class="section scope">
        <div class="line">
          <h2>研究时间线</h2>
          <span class="caption"
            >{{ studies.works.length }} 项研究分组　{{ editions.length }} 份发表稿</span
          >
        </div>
        <div class="two">
          <label class="label"
            >当前发表稿<select
              class="field"
              :value="primary.id"
              @change="select(($event.target as HTMLSelectElement).value)"
            >
              <optgroup
                v-for="(w, i) in studies.works"
                :key="w.id"
                :label="'研究 ' + (i + 1) + ' · ' + w.editions.length + ' 份发表稿'"
              >
                <option v-for="e in w.editions" :key="e.id" :value="e.id">
                  {{ e.fields.kind }} · {{ e.name }} · {{ e.fields.title }}
                </option>
              </optgroup>
            </select></label
          >
          <label class="label"
            >对照发表稿<select
              class="field"
              :disabled="!peers.length"
              :value="pair?.e.id || ''"
              @change="select(primary.id, ($event.target as HTMLSelectElement).value)"
            >
              <option disabled value="">
                {{ peers.length ? '请选择其他稿件' : '请再上传一份发表稿' }}
              </option>
              <option v-for="p in peers" :key="p.e.id" :value="p.e.id">
                {{ p.label }} · {{ p.e.fields.kind }} · {{ p.e.name }} · {{ p.e.fields.title }}
              </option>
            </select></label
          >
        </div>
        <ol class="track">
          <li v-for="e in study.editions" :key="e.id">
            <time>{{ e.date || e.fields.year || '日期待核验' }}</time>
            <span class="tag">{{ e.fields.kind }}</span>
            <strong class="danger" v-if="e.results?.withdrawal">撤回材料 · 仅供追溯</strong>
            <span>{{ e.fields.venue || '来源待核验' }}</span>
            <RouterLink class="cut" :to="base + '/' + e.id + '/preview?v=' + e.n"
              >{{ e.name }} · 文件 v{{ e.n }}</RouterLink
            >
            <button v-if="primary !== e" class="plain" @click="select(primary.id, e.id)">
              对比
            </button>
          </li>
        </ol>
        <template v-if="pair">
          <div class="review">
            <div class="line">
              <strong class="fields"><GitBranch :size="16" />{{ pair.label }}</strong>
              <div v-if="primary.editable && pair.e.editable" class="fields">
                <button v-if="pair.review" :disabled="busy" class="plain" @click="decide('reset')">
                  <RefreshCw :size="14" />重新匹配
                </button>
                <button
                  v-if="pair.label !== '已解除'"
                  :disabled="busy"
                  class="action"
                  @click="decide('separate')"
                >
                  <Unlink />{{ pair.linked ? '解除关联' : '排除关联' }}
                </button>
                <button
                  v-if="pair.label !== '人工确认'"
                  :disabled="busy"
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
            <details v-if="history.length">
              <summary class="caption">操作记录 · {{ history.length }}</summary>
              <p class="caption" v-for="(h, i) in history" :key="i">
                {{ h.at }}　{{ h.editor }}　{{ labels[h.decision] }}　文件
                {{ h.revisions.map((n) => 'v' + n).join(' / ') }} {{ h.current ? '' : ' · 旧记录' }}
              </p>
            </details>
          </div>
        </template>
      </section>
      <template v-if="pair">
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
      </template>
      <p v-else class="subtle">选择同库内另一份发表稿，即可核对版本关系和原文。</p>
    </template>
  </div>
</template>
<style scoped>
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
  display: flex;
  align-items: center;
  gap: 12px;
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
