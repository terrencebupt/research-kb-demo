<script setup lang="ts">
import { useSession } from '../../application/session'
import { canOpenReceipts, receiptPath } from '../../domain/processing'
import { useInstall } from './useInstall'
const session = useSession()
const { job, library, install, failure, running, label } = useInstall()
</script>
<template>
  <div v-if="job && (failure || job.ready < job.files.length)" class="subtle stack import-state">
    <div class="fields" role="status">
      <strong>公开原件</strong>
      <span>{{ label }}</span><span class="caption">{{
        running || '仅使用当前库内已发布的有效稿件'
      }}</span>
      <button
        v-if="!running && job.files.some((p) => !p.item && !p.error)"
        class="text-action"
        @click="install()"
      >
        继续导入
      </button>
    </div>
    <span class="field-error" v-if="failure">{{ failure }}</span>
    <div
      class="fields"
      v-for="p in job.files.filter((p) => p.error || p.status === '处理失败')"
      :key="p.id"
    >
      <span>{{ p.name }}</span>
      <small class="field-error">待核验 · {{ p.error || p.status }}</small>
      <button v-if="p.error" class="text-action" :disabled="!!running" @click="install(p.id)">
        重试导入
      </button>
      <RouterLink
        v-else-if="library && canOpenReceipts(library, session.data)"
        class="text-action"
        :to="receiptPath(library.id)"
        >查看处理任务</RouterLink
      >
    </div>
  </div>
</template>
<style scoped>
.import-state {
  margin: 8px 0;
  gap: 8px;
  overflow-wrap: anywhere;
}
.import-state .fields {
  flex-wrap: wrap;
}
</style>
