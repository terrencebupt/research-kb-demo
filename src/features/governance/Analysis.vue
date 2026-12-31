<script setup lang="ts">
import { ref, watch, computed, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Download, RefreshCw } from 'lucide-vue-next'
import { tabs, type Tab, type Filters } from '../../domain/analysis'
import { readAnalysis } from '../../application/service'
import { canOpenReceipts, receiptPath, receiptVersions } from '../../domain/processing'
import { useLibrary } from '../knowledge/library'
import Pager from './Pager.vue'
import SurfaceLayer from '../../ui/SurfaceLayer.vue'
import ReportLayout from './ReportLayout.vue'
import './governance.css'
import type { LibraryView } from '../../domain/knowledge'
const props = defineProps<{ library: LibraryView }>()
const descriptions: Record<Tab, string> = {
  visits: '按提问人、机构和时间查看问答访问记录与引用情况。',
  chunks: '按所属文档查看知识片段的命中与引用情况。',
  organizations: '按机构汇总本库的问答使用情况。',
  uploads: '按上传人、来源和处理状态追踪文件导入记录。',
  external: '按文件编号或名称核对外部文件的最新处理状态。',
}
const { s, base } = useLibrary(),
  route = useRoute(),
  router = useRouter()
const id = String(route.params.library),
  tab = route.path.split('/').at(-1) as Tab
const key = 'analysis/' + s.data!.context.epoch + '/' + s.role + '/' + id + '/'
const stored = (t: Tab) => JSON.parse(sessionStorage.getItem(key + t) ?? '{}') as Filters
const applied: Filters = Object.fromEntries(
  Object.entries(Object.keys(route.query).length ? route.query : stored(tab)).filter(
    ([, v]) => typeof v === 'string',
  ),
) as Filters
const batches = computed(() =>
  tab === 'uploads' && !applied.sample && canOpenReceipts(props.library, s.data)
    ? new Map(
        receiptVersions(props.library)
          .filter(({ v }) => v.upload ?? v.n === v.source)
          .map(({ i, v }) => [i.id + '-v' + v.n, v.batch!]),
      )
    : new Map<string, string>(),
)
const draft = ref<Filters>({ ...applied }),
  error = ref(''),
  failure = ref(''),
  busy = ref(false),
  modal = ref(false)
const ctx = s.data!.context
type Result = Awaited<ReturnType<typeof readAnalysis>>
let readyFor = ''
const result = ref<Result>(),
  prepared = ref(false)
const page = computed(() =>
  Math.max(
    1,
    Math.min(Number(applied.page) || 1, Math.ceil((result.value?.rows.length ?? 0) / 20)),
  ),
)
function search(filters: Filters, p = 1) {
  if (filters.start && filters.end && filters.start > filters.end) {
    error.value = '开始日期不能晚于结束日期'
    return
  }
  const query = { ...filters, page: String(p) }
  sessionStorage.setItem(key + tab, JSON.stringify(query))
  error.value = ''
  draft.value = { ...query }
  router.push({ query })
}
const read = () => readAnalysis(ctx, id, tab, applied, applied.sample)
let generation = 0
onUnmounted(() => generation++)
const refresh = ref(0)
watch(
  [() => s.data?.seq, refresh],
  async () => {
    const request = ++generation
    try {
      const fresh = await read()
      if (request === generation) {
        result.value = fresh
        failure.value = ''
      }
    } catch {
      if (request === generation) {
        failure.value = '统计读取失败，请重试'
        result.value = undefined
      }
    }
  },
  { immediate: true },
)
function startExport() {
  modal.value = true
  prepared.value = false
  error.value = ''
}
let ticket = ''
async function exportRows() {
  if (busy.value) return
  const snapshot = s.data!
  busy.value = true
  error.value = ''
  const request = generation
  try {
    const fresh = await read()
    if (
      request !== generation ||
      !fresh.rows.length ||
      JSON.stringify(fresh) !== JSON.stringify(result.value)
    )
      throw Error('数据或授权已变化，请重新申请')
    if (prepared.value && JSON.stringify(fresh) !== readyFor)
      throw Error('文件范围已过期，请重新生成')
    if (!prepared.value) {
      readyFor = JSON.stringify(fresh)
      const resultFile = await s.archive(snapshot, {
        sheet: {
          title: tabs[tab][0],
          rows: [fresh.header, ...fresh.rows],
          criteria: JSON.stringify({ tab, applied }),
        },
        source: { kind: 'analysis', library: id },
        module: '知识分析',
        range: tabs[tab][0] + ' · ' + fresh.rows.length + ' 条',
      })
      if (resultFile.error) throw Error(resultFile.error)
      ticket = resultFile.id
      prepared.value = true
      error.value = ''
      return
    }
    await s.download(ticket)
    modal.value = false
  } catch (e) {
    prepared.value = false
    error.value = String(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <ReportLayout title="知识分析" :library="library" analytics
    ><template #tabs>
      <RouterLink
        v-for="(labels, t) in tabs"
        :key="t"
        :to="{ path: base + '/analysis/' + t, query: stored(t) }"
        >{{ labels[0] }}</RouterLink
      >
    </template>
    <div class="fields">
      <div>
        <h1>{{ tabs[tab][0] }}</h1>
        <p class="caption">{{ descriptions[tab] }}</p>
        <p
          class="caption"
          v-if="!applied.sample && library.research && ['chunks', 'visits'].includes(tab)"
        >
          论文仅统计可定位到对应文档修订和切片的已选证据，同轮同片去重。示范库问答不计入业务访问。
        </p>
      </div>
      <button class="icon-btn push" aria-label="刷新统计" title="刷新统计" @click="refresh++">
        <RefreshCw />
      </button>
      <button class="action" :disabled="!result?.rows.length" @click="startExport">
        <Download :size="16" />导出 Excel
      </button>
    </div>

    <form class="fields filters" @submit.prevent="search(draft)">
      <select class="field" aria-label="数据范围" v-model="draft.sample">
        <option :value="undefined">本库记录</option>
        <option value="demo">分析样例</option>
        <option value="21">21 条命中样例</option>
      </select>
      <template v-if="tab !== 'external'"
        ><input class="field" aria-label="开始日期" v-model="draft.start" type="date" />至<input
          class="field"
          aria-label="结束日期"
          v-model="draft.end"
          type="date"
      /></template>
      <input
        class="field search-filter"
        v-for="label in tabs[tab].slice(1)"
        :key="label"
        :placeholder="label"
        :aria-label="label"
        v-model="draft[label]"
      />
      <input
        v-if="batches.size"
        v-model="draft.batch"
        class="field search-filter"
        aria-label="加工批次"
        placeholder="加工批次"
      />
      <button class="action solid">查询</button
      ><button class="action" type="button" @click="search({})">重置</button>
    </form>
    <p v-if="error && !modal" role="alert" class="problem">{{ error }}</p>
    <p class="caption">
      {{ applied.sample ? '独立样例 · 2026-12-14' : '当前有权查看的记录' }}　·　{{
        tab === 'external' ? '仅展示各外部编号的最近一次上传' : '按北京时间统计'
      }}
    </p>
    <div v-if="failure">
      {{ failure }} <button class="text-action" @click="refresh++">重试</button>
    </div>
    <template v-else-if="result">
      <div class="grid-scroll" :class="{ records: tab === 'visits' || tab === 'uploads' }">
        <table>
          <thead>
            <tr>
              <th v-for="col in result.header" :key="col">{{ col }}</th>
              <th v-if="batches.size">加工批次</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(record, i) in result.rows.slice((page - 1) * 20, page * 20)" :key="i">
              <td v-for="(v, k) in record" :key="k" :title="v">{{ v }}</td>
              <td v-if="batches.size">
                <RouterLink
                  class="text-action"
                  v-if="batches.has(record[0])"
                  :title="batches.get(record[0])"
                  :to="receiptPath(library.id, undefined, undefined, batches.get(record[0]))"
                  >{{ batches.get(record[0])?.slice(0, 8) }} · 同批回执</RouterLink
                ><span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="empty" v-if="!result.rows.length">暂无数据</p>
      </div>
      <Pager
        :page="page"
        :total="result.rows.length"
        :size="20"
        @change="search(applied, $event)"
      />
      <SurfaceLayer v-if="modal" title="导出 Excel" @close="modal = false">
        <p>
          {{ tabs[tab][0] }} · {{ prepared ? '文件已生成' : '预计导出' }}
          {{ result.rows.length }} 条，包含匹配的全部页。
        </p>
        <p v-if="error" class="field-error" role="alert">{{ error }}</p>
        <template #actions
          ><button class="action" @click="modal = false">取消</button
          ><button class="action solid" :disabled="busy" @click="exportRows">
            {{ prepared ? '领取文件' : '生成文件' }}
          </button></template
        >
      </SurfaceLayer></template
    >
    <p v-else>读取中…</p>
  </ReportLayout>
</template>
