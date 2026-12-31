<script setup lang="ts">
import { BookOpenCheck } from 'lucide-vue-next'
defineProps<{ creating?: boolean }>()
const enabled = defineModel<boolean>()
</script>

<template>
  <div class="subtle line">
    <div>
      <strong class="fields"><BookOpenCheck :size="16" />科研论文模板</strong>
      <div class="caption">
        {{
          enabled
            ? '从文本 PDF 提取题名、作者和 DOI。请在解析配置中核对定位与稿别选项。'
            : '默认使用通用文档解析。启用后可识别论文信息与稿别。'
        }}
        {{ creating ? '创建后为空库，需另行上传文件。' : '切换模板保留已有文件与解析记录。' }}
      </div>
    </div>
    <label class="fields" style="flex-shrink: 0">
      <input type="checkbox" v-model="enabled" aria-label="启用科研论文模板" />启用
    </label>
  </div>
</template>
