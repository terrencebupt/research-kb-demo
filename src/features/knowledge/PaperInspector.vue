<script setup lang="ts">
import { ref, computed, shallowRef, toRaw } from 'vue'
import { ScanText, Search } from 'lucide-vue-next'
import type { LibraryView, ItemView } from '../../domain/knowledge'
import { paperError, pendingFields, type PaperRecord, type Anchor } from '../../domain/paper'
import { extractResults, rowStatus } from '../../domain/paperClaims'
import { documentAction } from './library'
import { useSession } from '../../application/session'
import PaperFieldsForm from './PaperFieldsForm.vue'
const props = defineProps<{
  record?: PaperRecord
  text: string
  source: Blob
  library: LibraryView
  item: ItemView
  n: number
  editable: boolean
  active?: Anchor
}>()
const emit = defineEmits<{ locate: [anchor: Anchor]; saved: [] }>()
const s = useSession(),
  draft = shallowRef<PaperRecord>(),
  record = computed(() => draft.value ?? props.record)
const busy = ref(false),
  warning = ref(''),
  edit = ref(false),
  q = ref(props.active?.excerpt ?? ''),
  limit = ref(20)
const fields = ref(props.record ? { ...props.record.fields } : undefined)
const filtered = computed(
  () =>
    record.value?.anchors.filter((a) =>
      [a.excerpt, a.locator, a.section, a.statistic]
        .join(' ')
        .toLowerCase()
        .includes(q.value.toLowerCase()),
    ) ?? [],
)
const version = computed(() => props.item.versions?.find((v) => v.n === props.n))
const revision = ref(props.library.revision)
const selected = ref(-1),
  replacement = ref(-1)
const candidates = computed(() => {
  const p = props.record,
    a = p?.anchors[selected.value]
  if (!p || !a) return []
  const results = extractResults(p, props.text)
  return p.anchors.flatMap((b, i) =>
    b !== a &&
    b.page === a.page &&
    b.statistic === a.statistic &&
    b.locator === a.locator &&
    results.outcomes.some((o) => o.estimates.some((v) => v.anchor === b))
      ? [i]
      : [],
  )
})
function locate(a: Anchor) {
  selected.value = record.value!.anchors.indexOf(a)
  replacement.value = -1
  if (!edit.value) revision.value = props.library.revision
  emit('locate', a)
}
async function review(action: 'exclude' | 'restore' | 'correct') {
  const p = props.record
  if (!p) return
  if (
    await documentAction(
      props.library,
      {
        op: 'paperRow',
        item: props.item.id,
        n: props.n,
        extraction: p.extractionId,
        index: selected.value,
        action,
        target: action === 'correct' ? replacement.value : undefined,
      },
      revision.value,
    )
  ) {
    selected.value = -1
    emit('saved')
  } else warning.value = s.notice
}
function cancel() {
  edit.value = false
  draft.value = undefined
  warning.value = ''
}
function start() {
  if (!record.value) return
  revision.value = props.library.revision
  fields.value = { ...record.value.fields }
  edit.value = true
  warning.value = ''
}
async function analyze() {
  busy.value = true
  warning.value = ''
  try {
    const { prepare } = await import('./prepare')
    const data = await prepare(new File([props.source], 'paper.pdf'), props.library.config, true)
    draft.value = data.paper
    if (draft.value && props.record?.edited) draft.value.fields = { ...props.record.fields }
    start()
  } catch (e) {
    warning.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function save() {
  if (!fields.value) return
  warning.value = paperError(fields.value)
  if (warning.value) return
  if (
    await documentAction(
      props.library,
      {
        op: 'paperFields',
        item: props.item.id,
        n: props.n,
        fields: { ...fields.value },
        analysis: toRaw(draft.value),
      },
      revision.value,
    )
  ) {
    edit.value = false
    emit('saved')
  } else warning.value = s.notice
}
</script>
<template>
  <aside class="stack paper-info">
    <div class="line">
      <h3 class="fields"><ScanText :size="16" />论文解析</h3>
      <div class="fields" v-if="editable && record && !edit">
        <button class="plain" :disabled="busy" @click="analyze">
          {{ busy ? '解析中…' : '重新提取' }}
        </button>
        <button class="plain" :disabled="busy" @click="start">校正信息</button>
      </div>
    </div>
    <p v-if="warning" role="alert" class="field-error">{{ warning }}</p>
    <template v-if="!record">
      <p class="caption">该修订尚无论文解析记录。已处理完成的 PDF 可由编辑者补充解析。</p>
      <button v-if="editable" class="action primary" :disabled="busy" @click="analyze">
        {{ busy ? '解析中…' : '解析此论文' }}
      </button>
    </template>
    <template v-else>
      <template v-if="fields && edit && editable">
        <small class="caption" v-if="draft"
          >这是从当前源文件重新提取的预览。保存后仅更新本次修订的论文信息与线索。</small
        >
        <PaperFieldsForm v-model="fields" :record="record" />
        <div class="fields">
          <button class="action primary" :disabled="s.busy" @click="save">保存论文信息</button>
          <button class="action" @click="cancel">取消</button>
        </div>
      </template>
      <template v-else>
        <div class="fields">
          <span class="tag-small">{{ record.fields.kind }}</span><span class="caption"
            >{{ record.pages }} 页 · {{ record.edited ? '已人工校正' : '自动提取，待核验' }}</span
          >
        </div>
        <strong>{{ record.fields.title || '题名待核验' }}</strong>
        <div class="muted">{{ record.fields.authors || '作者待核验' }}</div>
        <div>{{ record.fields.venue || '来源待核验' }}　{{ record.fields.year }}</div>
        <span>DOI　{{ record.fields.doi || '未识别' }}</span>
        <div class="caption">
          {{ version?.paperIndex?.edition || record.fields.kind }} ·
          {{ version?.paperIndex?.date || record.fields.year || '日期待核验' }} · 平台修订 {{ n }} ·
          {{ version?.count }} 个切片
        </div>
        <details class="caption">
          <summary>解析批次与原件校验</summary>
          <div style="overflow-wrap: anywhere">
            加工批次　{{ version?.batch || '未记录' }}<br />解析编号　{{ record.extractionId
            }}<br />SHA-256　{{ record.fingerprint }}
          </div>
        </details>
        <small class="caption" v-if="pendingFields(record.fields)"
          >待核验　{{ pendingFields(record.fields) }}</small
        >
        <small v-if="record.emptyPages.length" class="field-error"
          >第 {{ record.emptyPages.join('、') }} 页缺少文字层</small
        >
      </template>
      <hr />
      <strong>原文线索 · {{ filtered.length }}</strong>
      <small class="caption"
        >按页提取的段落、图表标题与统计行。请对照原文核验，表格行列可能错位。{{
          record.truncated ? '仅显示前 400 条。' : ''
        }}</small
      >
      <label class="fields"
        ><Search :size="15" /><input
          class="field"
          aria-label="筛选原文线索"
          v-model.trim="q"
          @input="limit = 20"
          placeholder="搜索 HR、Table、结果…"
      /></label>
      <p v-if="!filtered.length" class="caption">暂无匹配线索，可直接查阅左侧原件。</p>
      <div v-if="editable && !edit && record.anchors[selected]?.statistic" class="stack subtle">
        <strong
          >复核第 {{ record.anchors[selected].page }} 页 ·
          {{ record.anchors[selected].statistic }}</strong
        >
        <small>{{ record.anchors[selected].excerpt }}</small>
        <small>错行将从新问答和评测中排除。校正仅能选择同表内已定位的原文行。</small>
        <select
          v-if="candidates.length"
          class="field"
          aria-label="校正至原文行"
          v-model="replacement"
        >
          <option :value="-1">仅标记待核验</option>
          <option v-for="index in candidates" :key="index" :value="index">
            {{ record.anchors[index].excerpt }}
          </option>
        </select>
        <div class="fields">
          <button
            class="action"
            :disabled="s.busy"
            @click="review(replacement < 0 ? 'exclude' : 'correct')"
          >
            {{ replacement < 0 ? '排除错行' : '校正引用行' }}
          </button>
          <button
            class="text-action"
            v-if="
              rowStatus(record, record.anchors[selected]) &&
              rowStatus(record, record.anchors[selected])?.action !== 'restore'
            "
            :disabled="s.busy"
            @click="review('restore')"
          >
            恢复原行
          </button>
        </div>
      </div>
      <button
        class="anchor"
        v-for="a in filtered.slice(0, limit)"
        :key="a.page + '-' + a.start"
        :aria-pressed="active?.page === a.page && active?.start === a.start"
        @click="locate(a)"
      >
        <span
          >第 {{ a.page }} 页 · {{ a.locator || a.statistic || a.section }} ·
          {{ a.box ? '定位原行' : '定位原页' }}</span
        >
        <small v-if="rowStatus(record, a)?.action === 'exclude'" class="field-error"
          >待核验 · 已排除</small
        >
        <small v-if="rowStatus(record, a)?.action === 'correct'" class="field-error"
          >已校正至 {{ record.anchors[rowStatus(record, a)!.target!]?.excerpt }}</small
        >
        <div>{{ a.excerpt }}</div>
      </button>
      <button v-if="filtered.length > limit" class="action" @click="limit += 20">加载更多</button>
    </template>
  </aside>
</template>
<style scoped>
.paper-info {
  padding: 18px;
  overflow: auto;
  min-width: 0;
  overflow-wrap: anywhere;
  gap: 12px;
  background: white;
  font-size: 13px;
  line-height: 1.65;
  border-left: 1px solid var(--line);
}
.paper-info > * {
  flex-shrink: 0;
}
.paper-info hr {
  width: 100%;
  border: 0;
  border-top: 1px solid var(--line);
  margin: 0;
}
.paper-info input {
  min-width: 0;
  flex: 1;
}
.anchor {
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
  text-align: left;
  white-space: normal;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.anchor span {
  display: block;
  color: var(--kb-accent);
  font-size: 12px;
  margin-bottom: 4px;
}
.anchor:hover,
.anchor[aria-pressed='true'] {
  background: var(--tint);
  border-color: var(--kb-accent);
}
</style>
