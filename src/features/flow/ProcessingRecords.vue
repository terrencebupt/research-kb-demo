<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSession } from '../../application/session'
import { linkedJob, runPath } from '../../domain/processing'
import type { LibraryView } from '../../domain/knowledge'
import type { ProcessingRow } from './useReceipts'
import SurfaceLayer from '../../ui/SurfaceLayer.vue'
import TaskControl from '../knowledge/TaskControl.vue'
import { documentAction } from '../knowledge/library'
import { publicPDF } from '../knowledge/useInstall'
const props = defineProps<{ library: LibraryView; r: ProcessingRow; direct: boolean }>()
defineEmits<{ close: []; all: [] }>()
const s = useSession(),
  busy = ref(false)
const job = computed(() =>
  linkedJob(s.data?.studio.jobs ?? [], props.library.id, props.r.id, props.r.v),
)
async function restore(file: File | string) {
  const l = props.library,
    { id, n, hash } = props.r
  if (!hash || busy.value) return
  busy.value = true
  try {
    const original = typeof file === 'string' ? await publicPDF(file) : file
    if (props.library.id === l.id && props.r.id === id && props.r.n === n)
      await documentAction(l, { op: 'restorePaper', item: id, n, hash, file: original })
  } catch (e) {
    s.notify((e as Error).message, true)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <SurfaceLayer title="查看详情 · 文档回执" mode="drawer" :width="536" @close="$emit('close')">
    <div class="pipeline stack receipt">
      <h3>{{ r.v.title }}</h3>
      <span class="caption"
        >{{ library.name }} · 文件 v{{ r.n }} ·
        {{ r.v.paperIndex?.edition || r.v.format.toUpperCase() }} ·
        {{ r.v.at.replace('T', ' ') }}</span
      >
      <dl>
        <dt>处理状态</dt>
        <dd>
          <TaskControl
            v-if="r.i.versions?.at(-1)?.n === r.n"
            :item="r.i"
            :library="library"
            detail
            receipt
          /><span v-else>{{ r.v.stage }} · 历史修订 {{ r.v.reason }}</span
          ><span v-if="r.i.republishRequired">已恢复，待重新发布</span>
        </dd>
        <dt>加工批次</dt>
        <dd>{{ r.v.batch }}</dd>
        <dt>原件校验</dt>
        <dd>
          {{ r.missing ? '原件缺失或指纹异常' : r.hash ? '指纹一致' : '未记录指纹'
          }}{{ r.pages ? ' · ' + r.pages + ' 页' : '' }}
        </dd>
        <dt>解析文本</dt>
        <dd>
          {{
            r.receipt && r.chars !== undefined ? r.chars.toLocaleString() + ' 字符' : '暂无解析回执'
          }}
        </dd>
        <dt>切片数</dt>
        <dd>
          <RouterLink
            class="text-action"
            v-if="r.receipt && r.v.publishedAt && !r.missing"
            :to="r.base + '/chunk?v=' + r.n"
            >{{ r.receipt.count }} 个切片</RouterLink
          ><span v-else>{{ r.receipt?.count ?? '暂无切片回执' }}</span>
        </dd>
        <dt>定位锚点</dt>
        <dd>{{ r.receipt && r.anchors !== undefined ? r.anchors + ' 处' : '未记录' }}</dd>
        <template v-if="r.receipt && r.extraction"
          ><dt>抽取批次</dt>
          <dd>{{ r.extraction }}</dd></template
        >
        <dt>流程运行</dt>
        <dd>
          <RouterLink v-if="job" class="text-action" :to="{ path: runPath, query: { job: job.id } }"
            >{{ job.id }} · p{{ job.n }} · {{ job.state }}</RouterLink
          ><span v-else>{{ r.v.flowJob ? '关联运行已不可访问' : '未触发独立编排' }}</span>
        </dd>
      </dl>
      <div v-if="r.hash" class="soft">
        SHA-256
        <p>{{ r.hash }}</p>
      </div>
      <details>
        <summary>处理记录 · {{ r.v.attempts.length }} 次</summary>
        <p class="caption" v-for="(a, i) in r.v.attempts" :key="a.id">
          第 {{ i + 1 }} 次 · {{ a.at.replace('T', ' ') }} · {{ a.result || r.v.stage }}<br />{{
            a.id
          }}
          {{ a.id === r.receipt?.attempt ? ' · 生成切片回执' : '' }}
        </p>
      </details>
      <template v-if="r.hash && !r.blob">
        <button v-if="r.local" class="text-action" :disabled="busy" @click="restore(r.local)">
          重试读取原件
        </button>
        <label v-else
          >补回同一原件<input
            type="file"
            accept=".pdf"
            :disabled="busy"
            @change="
              ($event.target as HTMLInputElement).files?.[0] &&
              restore(($event.target as HTMLInputElement).files![0])
            "
        /></label>
      </template>
      <div class="fields">
        <RouterLink class="action primary" v-if="!r.missing" :to="r.base + '/preview?v=' + r.n"
          >原文预览</RouterLink
        >
        <RouterLink
          v-if="library.level >= 5 && r.v.upload"
          class="action"
          :to="{
            path: '/knowledge/' + library.id + '/analysis/uploads',
            query: { batch: r.v.batch },
          }"
          >同批上传日志</RouterLink
        >
        <button v-if="direct" class="text-action" @click="$emit('all')">查看全部回执</button>
      </div>
    </div></SurfaceLayer
  >
</template>
<style scoped>
.pipeline.receipt {
  height: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  padding: 0;
  background: transparent;
  overflow-wrap: anywhere;
  font-size: 14px;
}
.receipt dl {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 14px 10px;
  margin: 0;
  border-block: 1px solid var(--line);
  padding: 16px 0;
  line-height: 1.5;
}
.receipt dt,
.receipt .soft {
  color: var(--muted);
}
.receipt dd,
.receipt h3 {
  margin: 0;
}
.receipt .soft {
  font-size: 12px;
  font-family: monospace;
}
.receipt summary {
  cursor: pointer;
}
.receipt .fields {
  flex-wrap: wrap;
}
</style>
