<script setup lang="ts">
import { BookOpenCheck } from 'lucide-vue-next'
const enabled = defineModel<boolean>()
</script>

<template>
  <div class="subtle line">
    <div>
      <strong class="fields"><BookOpenCheck :size="16" />科研论文模板</strong>
      <div class="caption">
        按论文整理 PDF 题名、作者、DOI 和页内证据。关闭后保留已有文件和解析记录。
      </div>
    </div>
    <label class="fields" style="flex-shrink: 0">
      <input type="checkbox" v-model="enabled" aria-label="启用科研论文模板" />启用
    </label>
  </div>
</template>
