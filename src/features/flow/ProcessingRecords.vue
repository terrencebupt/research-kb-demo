<script setup lang="ts">
import { computed, ref, watch, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronLeft, RefreshCw } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { readProcessing } from '../../application/service'
import { papers } from '../../domain/paperManifest'
import { checkOriginal } from '../../domain/paperEvidence'
import { documentAction } from '../knowledge/library'
import { publicPDF } from '../knowledge/useInstall'
import TaskControl from '../knowledge/TaskControl.vue'
import InstallProgress from '../knowledge/InstallProgress.vue'
const s = useSession(),
  route = useRoute(),
  router = useRouter()
const libraries = computed(
  () =>
    s.data?.knowledge.libraries.filter((l) => l.research && l.level >= 4 && l.state === '使用中') ??
    [],
)
const lib = computed(() =>
  libraries.value.find((l) => l.id === (route.query.library || libraries.value[0]?.id)),
)
const records = shallowRef<Awaited<ReturnType<typeof readProcessing>>>()
const term = ref(''),
  error = ref(''),
  busy = ref(false)
function switchLibrary(library: string) {
  term.value = ''
  void router.replace({ query: { library } })
}
let request = 0
async function load() {
  const ticket = ++request
  records.value = undefined
  error.value = ''
  if (!lib.value || !s.data) return
  try {
    const rows = await readProcessing(s.data.context, lib.value.id)
    for (const row of rows) {
      if (row.blob && row.hash)
        try {
          await checkOriginal(row.blob, row.hash)
        } catch {
          row.missing = true
        }
    }
    if (ticket === request) records.value = rows
  } catch (e) {
    if (ticket === request) error.value = (e as Error).message
  }
}
watch(
  () =>
    [
      lib.value?.id,
      lib.value?.revision,
      s.data?.authRevision,
      s.data?.knowledge.accessRevision,
      lib.value?.items.map((i) => i.process).join('|'),
    ].join('/'),
  () => {
    void load()
  },
  { immediate: true },
)
const results = computed(
  () =>
    records.value?.flatMap((row) => {
      const i = lib.value?.items.find((x) => x.id === row.id)
      const v = i?.versions?.find((x) => x.n === row.n)
      if (
        !i ||
        !v ||
        ![v.title, v.filename, v.batch, v.paperIndex?.topic, v.stage]
          .join(' ')
          .toLowerCase()
          .includes(term.value.toLowerCase())
      )
        return []
      const base = '/knowledge/' + lib.value!.id + '/' + i.id
      return [{ ...row, i, v, base, local: papers.find((p) => p.fingerprint === row.hash)?.id }]
    }) ?? [],
)
async function restore(id: string, n: number, hash: string, file: File | string) {
  const l = lib.value
  if (!l) return
  busy.value = true
  try {
    const original = typeof file === 'string' ? await publicPDF(file) : file
    if (
      lib.value?.id === l.id &&
      (await documentAction(l, { op: 'restorePaper', item: id, n, hash, file: original }))
    )
      await load()
  } catch (e) {
    s.notify((e as Error).message, true)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="pipeline process">
    <div class="fields">
      <RouterLink class="text-action" to="/flow"><ChevronLeft :size="16" />知识加工</RouterLink>
      <h1>文档加工记录</h1>
    </div>
    <p class="caption">按文件修订查看解析与切片回执。独立编排任务仅在实际触发后显示。</p>
    <div class="fields filters">
      <select
        class="field"
        aria-label="加工知识库"
        :value="lib?.id"
        @change="switchLibrary(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="l in libraries" :key="l.id" :value="l.id">{{ l.name }}</option>
      </select>
      <input
        class="field"
        type="search"
        v-model.trim="term"
        placeholder="研究、文件、批次或状态"
        aria-label="搜索加工记录"
      />
      <button class="action" @click="load"><RefreshCw :size="14" />刷新</button>
      <RouterLink v-if="lib" class="action push" :to="'/knowledge/' + lib.id + '/0/folder'"
        >返回知识库</RouterLink
      >
    </div>
    <InstallProgress v-if="lib && lib.id === s.data?.installation?.library" />
    <p v-if="!lib || error" role="alert">{{ error || '当前知识库不可用或无查看权限' }}</p>
    <p v-else-if="!records">核对原件与切片回执中…</p>
    <p v-else-if="!results.length">暂无符合条件的文档加工记录</p>
    <div v-else class="box list">
      <table>
        <thead>
          <tr>
            <th>原件 / 修订</th>
            <th>加工批次</th>
            <th>解析结果</th>
            <th>切片回执</th>
            <th>状态 / 操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in results" :key="r.id + r.n">
            <td>
              <RouterLink :to="r.base + '/preview?v=' + r.n" class="text-action">{{
                r.v.title
              }}</RouterLink>
              <small
                >{{ r.v.paperIndex?.topic }} {{ r.v.paperIndex?.edition }} · 修订 {{ r.n }}</small
              >
            </td>
            <td>
              <details>
                <summary>{{ r.v.batch?.slice(0, 8) || '未记录' }}</summary>
                {{ r.v.batch
                }}<small v-for="a in r.v.attempts" :key="a.id"
                  >{{ a.at.replace('T', ' ') }} · {{ a.result || r.v.stage }} · {{ a.id }}</small
                >
              </details>
              <small>{{ r.v.at.replace('T', ' ') }}</small>
            </td>
            <td>
              <span v-if="r.missing || !r.hash" class="field-error"
                >{{ r.missing ? '原件异常' : '缺少解析' }} · 待核验</span
              >
              <span v-else class="pass" :title="r.hash">指纹一致 · {{ r.pages }} 页</span>
              <small
                >{{ r.chars?.toLocaleString() ?? '—' }} 字符 · {{ r.anchors ?? '—' }} 处定位</small
              >
            </td>
            <td>
              <template v-if="r.receipt">
                <RouterLink
                  v-if="r.v.publishedAt"
                  class="text-action"
                  :to="r.base + '/chunk?v=' + r.n"
                  >{{ r.receipt.count }} 个切片</RouterLink
                ><span v-else>{{ r.receipt.count }} 个切片</span>
                <small :title="r.receipt.attempt"
                  >{{ r.receipt.at.replace('T', ' ') }} · {{ r.receipt.attempt.slice(0, 8) }}</small
                > </template
              ><span v-else>暂无回执</span>
            </td>
            <td>
              <TaskControl
                v-if="r.i.versions?.at(-1)?.n === r.n"
                :item="r.i"
                :library="lib"
                detail
              />
              <span v-else>{{ r.v.stage }} · 历史修订</span>
              <template v-if="r.hash && !r.blob">
                <button
                  v-if="r.local"
                  class="text-action"
                  :disabled="busy"
                  @click="restore(r.id, r.n, r.hash, r.local)"
                >
                  重试读取原件
                </button>
                <label v-else
                  >补回同一原件<input
                    type="file"
                    accept=".pdf"
                    :disabled="busy"
                    @change="
                      ($event.target as HTMLInputElement).files?.[0] &&
                      restore(r.id, r.n, r.hash, ($event.target as HTMLInputElement).files![0])
                    "
                /></label>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
<style scoped>
.process {
  padding: 24px;
  min-width: 0;
  overflow: auto;
}
.filters {
  flex-wrap: wrap;
  gap: 10px;
  margin: 20px 0;
}
.filters .field {
  max-width: 260px;
}
.list {
  overflow: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-size: 13px;
  text-align: left;
}
th,
td {
  padding: 16px 14px;
  min-width: 135px;
  max-width: 275px;
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--line);
}
th {
  background: var(--aside);
  color: var(--muted);
  font-weight: 500;
}
small {
  font-size: 12px;
  display: block;
  color: var(--muted);
  margin-top: 6px;
}
.pass {
  color: #137557;
}
summary {
  cursor: pointer;
}
@media (max-width: 800px) {
  .process {
    padding: 12px;
  }
  .filters .field {
    max-width: 100%;
  }
  .filters .push {
    margin: 0;
  }
  table,
  tbody,
  tr,
  td {
    display: block;
  }
  thead {
    display: none;
  }
  tr {
    padding: 12px;
    border-bottom: 1px solid var(--line);
  }
  td {
    max-width: none;
    border: none;
    padding: 6px;
    min-width: 0;
  }
  td:nth-child(2) summary::before {
    content: '加工批次　';
  }
}
</style>
