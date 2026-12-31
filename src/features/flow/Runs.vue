<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, Activity, CircleCheck, CircleX } from 'lucide-vue-next'
import { week } from '../../domain/pipeline'
import { allows } from '../../domain/flowAccess'
import { filtered, releaseOf, runLabel, duration, running } from '../../domain/execution'
import { useStudio } from './studio'
import Pager from '../knowledge/Pager.vue'
import ProcessingRecords from './ProcessingRecords.vue'
import { useReceipts } from './useReceipts'
import { tableHistory } from '../../app/pageHistory'
import InstallProgress from '../knowledge/InstallProgress.vue'
import RunDetail from './RunDetail.vue'
const route = useRoute(),
  { studio, s } = useStudio()
const cache = tableHistory('flow-runs'),
  old = cache.saved
const receipts = useReceipts()
const {
  files,
  lib,
  libraries,
  detail,
  results,
  draft: documentFilters,
  page: documentPage,
  data,
} = receipts
function defaults(flow = '') {
  const { start, last } = week([])
  return { from: flow ? '' : start, to: flow ? '' : last, term: '', state: '全部结果', flow }
}
const criteria = ref(
    old
      ? {
          term: old.term,
          state: old.task ?? '全部结果',
          from: old.from,
          to: old.to,
          flow: old.group ?? '',
        }
      : defaults(String(route.query.flow ?? '')),
  ),
  query = ref({ ...criteria.value }),
  page = ref(old?.page ?? 1),
  id = ref(''),
  error = ref('')
const failed = ref(false)
function retryQuery() {
  failed.value = false
  if (files.value) void receipts.load()
  else submit()
}
const flows = computed(() => studio.value.flows.filter((f) => allows(f, s.role, 'logs')))
const rows = computed(() => filtered(studio.value, query.value))
const selected = computed(() => studio.value.jobs.find((j) => j.id === id.value))
const metrics = computed(() => [
  { label: '累计运行', value: rows.value.length, icon: Activity, tone: 'pending' },
  {
    label: '运行成功',
    value: rows.value.filter((j) => j.state === '运行成功').length,
    icon: CircleCheck,
    tone: 'on',
  },
  {
    label: '运行失败',
    value: rows.value.filter((j) => j.state === '运行失败').length,
    icon: CircleX,
    tone: 'bad',
  },
])
onUnmounted(() =>
  cache.save({
    ...query.value,
    task: query.value.state,
    group: query.value.flow,
    page: page.value,
    size: 20,
    sort: 0,
  }),
)
function submit() {
  if (failed.value) return
  const { from, to } = criteria.value
  if (from && to && from > to) {
    error.value = '结束日期不能早于开始日期'
    return
  }
  error.value = ''
  page.value = 1
  query.value = { ...criteria.value }
}
function reset() {
  failed.value = false
  criteria.value = defaults()
  submit()
}
watch(
  () => route.query.job,
  (v) => {
    if (!v) return
    id.value = String(v)
    const job = selected.value
    if (job) {
      criteria.value = defaults(job.flow)
      submit()
      page.value = Math.floor(rows.value.indexOf(job) / 20) + 1
    } else error.value = '该运行已不可访问'
  },
  { immediate: true },
)
</script>
<template>
  <div class="pipeline">
    <div class="panel-page stack">
      <div class="line">
        <RouterLink to="/flow" class="icon-btn" aria-label="返回流程"><ArrowLeft /></RouterLink>
        <h1>运行日志</h1>
        <span class="badge">本地模拟</span
        ><small class="caption push">按创建时间统计 · 北京时间</small
        ><button v-if="s.role === 'a'" class="plain caption" @click="failed = true">
          模拟加载失败
        </button>
      </div>
      <div class="run-stats">
        <div v-for="m in metrics" :key="m.label" class="box line">
          <span class="badge" :class="m.tone"><component :is="m.icon" :size="20" /></span
          >{{ m.label }}<strong class="push">{{ m.value }}</strong>
        </div>
      </div>
      <div
        class="fields sources"
        role="group"
        aria-label="记录来源"
        v-if="files || libraries.length"
      >
        <span class="caption">记录来源</span>
        <button
          class="action"
          :class="{ primary: !files }"
          :aria-pressed="!files"
          @click="files = false"
        >
          流程运行
        </button>
        <button
          class="action"
          :class="{ primary: files }"
          :aria-pressed="files"
          @click="files = true"
        >
          文档回执
        </button>
        <small class="caption" v-if="files">上方仅统计流程运行，入库和重试按文件修订合并。</small>
      </div>
      <form v-if="!files" class="fields filters" @submit.prevent="submit">
        <label class="label"
          >开始日期<input type="date" class="field" v-model="criteria.from"
        /></label>
        <label class="label"
          >结束日期<input type="date" class="field" v-model="criteria.to"
        /></label>
        <label class="label"
          >流程名称<input class="field" placeholder="输入名称关键词" v-model="criteria.term"
        /></label>
        <label v-if="criteria.flow" class="label"
          >选择流程<select class="field" v-model="criteria.flow">
            <option value="">全部流程</option>
            <option v-for="f in flows" :value="f.id" :key="f.id">{{ f.draft.name }}</option>
          </select></label
        >
        <label class="label"
          >运行结果<select class="field" aria-label="运行结果" v-model="criteria.state">
            <option
              v-for="v in ['全部结果', '运行成功', '运行失败', '等待中', '运行中', '已取消']"
              :key="v"
            >
              {{ v }}
            </option>
          </select></label
        >
        <button class="action primary">查询</button
        ><button type="button" class="action" @click="reset">重置</button>
      </form>
      <form v-else class="fields filters" @submit.prevent="receipts.submit">
        <label class="label"
          >知识库<select
            aria-label="知识库"
            class="field"
            :disabled="receipts.direct"
            :value="lib?.id ?? ''"
            @change="receipts.select(($event.target as HTMLSelectElement).value)"
          >
            <option disabled value="">不可访问</option>
            <option v-for="l in libraries" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select></label
        >
        <label class="label"
          >开始日期<input class="field" type="date" v-model="documentFilters.from"
        /></label>
        <label class="label"
          >结束日期<input class="field" type="date" v-model="documentFilters.to"
        /></label>
        <label class="label"
          >搜索文件<input
            class="field"
            v-model="documentFilters.term"
            placeholder="文件、批次或研究"
        /></label>
        <label class="label"
          >处理状态<select class="field" v-model="documentFilters.state">
            <option value="">全部状态</option>
            <option
              v-for="v in [
                '已发布',
                '待处理',
                '解析中',
                '已解析',
                '等待准入',
                '发布中',
                '处理失败',
                '已取消',
                '未发布',
                '待重新发布',
                '原件异常',
              ]"
              :key="v"
            >
              {{ v }}
            </option>
          </select></label
        >
        <button class="action primary">查询</button
        ><button class="action" type="button" @click="receipts.reset">重置</button>
        <button class="text-action" type="button" @click="receipts.load">刷新</button>
      </form>
      <template v-if="files">
        <InstallProgress
          v-if="lib && lib.id === s.data?.installation?.library && !receipts.direct"
        />
        <div v-if="receipts.direct" class="fields caption">
          当前限定{{ receipts.scope?.item ? '单份文档修订' : '同批上传文件' }}
          <button class="text-action" @click="receipts.all">查看全部回执</button>
        </div>
        <p class="danger" role="alert" v-if="receipts.inputError.value || receipts.error.value">
          {{ receipts.inputError.value || receipts.error.value }}
        </p>
        <p class="caption" v-else-if="!data">正在核对文档与切片回执…</p>
      </template>
      <div v-if="failed" class="soft line">
        日志加载失败，已保留上次查询条件。<button class="text-action" @click="retryQuery">
          重新加载
        </button>
      </div>
      <p v-if="error && !files" class="danger">{{ error }}</p>
      <div class="run-table">
        <table>
          <thead>
            <tr>
              <th
                v-for="col in files
                  ? ['处理状态', '文件 / 修订', '入库时间', '原件校验', '切片回执', '操作']
                  : ['运行结果', '流程名称', '运行时间', '耗时', '版本', '操作']"
                :key="col"
              >
                {{ col }}
              </th>
            </tr>
          </thead>
          <tbody v-if="files">
            <tr
              v-for="r in results.slice((documentPage - 1) * 20, documentPage * 20)"
              :key="r.id + '/' + r.n"
            >
              <td>
                <span
                  class="badge"
                  :class="{
                    on: r.status === '已发布',
                    bad: r.missing || r.status === '处理失败',
                    pending: r.v.due,
                  }"
                  >{{ r.status }}</span
                >
              </td>
              <td>
                <RouterLink
                  v-if="!r.missing"
                  class="text-action"
                  :to="r.base + '/preview?v=' + r.n"
                  >{{ r.v.title }}</RouterLink><span v-else>{{ r.v.title }}</span
                ><small class="caption meta"
                  >文件 v{{ r.n }} ·
                  {{ r.v.paperIndex?.edition || r.v.format.toUpperCase() }}</small
                >
              </td>
              <td>
                {{ r.v.at.replace('T', ' ')
                }}<small class="caption meta" :title="r.v.batch"
                  >批次 {{ r.v.batch?.slice(0, 8) }}</small
                >
              </td>
              <td :title="r.hash">
                {{ r.missing ? '待核验' : r.hash ? '指纹一致' : '未记录指纹' }}
              </td>
              <td>
                <RouterLink
                  v-if="r.receipt && r.v.publishedAt && !r.missing"
                  class="text-action"
                  :to="r.base + '/chunk?v=' + r.n"
                  >{{ r.receipt.count }} 个切片</RouterLink
                ><span v-else>{{ r.receipt?.count ?? '暂无回执' }}</span>
              </td>
              <td>
                <button class="text-action" @click="receipts.view(r.id, r.n)">查看详情</button>
              </td>
            </tr>
          </tbody>
          <tbody v-else>
            <tr v-for="j in rows.slice((page - 1) * 20, page * 20)" :key="j.id">
              <td>
                <span
                  class="badge"
                  :class="{
                    on: j.state === '运行成功',
                    bad: j.state === '运行失败',
                    pending: !!j.exec && running(j),
                  }"
                  >{{ runLabel(j) }}</span
                >
              </td>
              <td>
                {{ releaseOf(studio, j)?.graph.name }}
                <small v-if="j.exec?.retryOf" class="badge">关联运行</small>
              </td>
              <td>{{ j.at.replace('T', ' ') }}</td>
              <td>
                {{
                  duration(
                    j.exec?.started && j.exec.ended ? j.exec.ended - j.exec.started : undefined,
                  )
                }}
              </td>
              <td>p{{ j.n }}</td>
              <td>
                <button class="text-action" @click="id = j.id">
                  {{ !j.exec && j.key && j.state === '等待中' ? '交付样例' : '查看详情' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template v-if="files">
        <p v-if="data && !results.length" class="caption soft">
          {{ receipts.direct ? '指定回执不可访问或不符合筛选条件' : '暂无符合条件的文档回执' }}
        </p>
        <Pager v-model="documentPage" :total="results.length" :size="20" />
        <ProcessingRecords
          v-if="detail && lib"
          :library="lib"
          :r="detail"
          :direct="receipts.direct"
          @all="receipts.all"
          @close="receipts.close"
        />
      </template>
      <template v-else>
        <p v-if="!rows.length" class="caption soft">暂无符合条件的记录</p>
        <Pager v-model="page" :total="rows.length" :size="20" />
        <RunDetail
          v-if="selected"
          :key="selected.id"
          :job="selected"
          @view="id = $event"
          @close="id = ''"
        />
      </template>
    </div>
  </div>
</template>
<style scoped>
.run-table {
  overflow: auto;
  max-width: 100%;
  flex-shrink: 0;
}
.sources {
  flex-wrap: wrap;
}
.meta {
  display: block;
  margin-top: 5px;
}
.run-table td {
  overflow-wrap: anywhere;
}
.run-table table {
  min-width: 760px;
}

.run-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.run-stats .badge {
  padding: 10px;
  border-radius: 12px;
}
.run-stats strong {
  font-size: 25px;
  font-variant-numeric: tabular-nums;
}
.filters {
  align-items: flex-end;
  flex-wrap: wrap;
  padding: 6px 0;
}
.filters label {
  flex: 1;
  min-width: 118px;
}
.filters input[type='date'] {
  min-width: 143px;
}
tbody tr:hover {
  background: #f8faff;
}
td:nth-child(2) {
  max-width: 240px;
}
</style>
