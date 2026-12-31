<script setup lang="ts">
import type { Config } from '../../domain/knowledge'
const props = defineProps<{ config: Config; readonly?: boolean }>()
const emit = defineEmits<{ change: [Config] }>()
const options = [
  ['paperPages', '保留来源页码'],
  ['paperTables', '定位表头与行号'],
  ['paperKind', '自动填入稿别'],
] as const
function set(key: (typeof options)[number][0], event: Event) {
  const value = (event.target as HTMLInputElement).checked
  const next = { ...props.config }
  if (value) delete next[key]
  else next[key] = false
  emit('change', next)
}
</script>
<template>
  <div class="subtle stack" role="group" aria-label="论文解析选项">
    <strong>论文解析</strong>
    <div class="fields paper-options">
      <label v-for="[key, title] in options" :key="key">
        <input
          type="checkbox"
          :disabled="readonly || (key === 'paperTables' && config.paperPages === false)"
          :checked="config[key] !== false && (key !== 'paperTables' || config.paperPages !== false)"
          @change="set(key, $event)"
        />
        {{ title }}
      </label>
    </div>
    <small class="caption"
      >{{
        config.paperPages === false
          ? '未保留来源页码，无法精确定位原文与表格。'
          : '仅对新提交的文本 PDF 生效，缺少页码时无法精确定位。'
      }}{{ readonly ? ' 可在解析配置中调整。' : '' }}</small
    >
  </div>
</template>
<style scoped>
.paper-options {
  flex-wrap: wrap;
  gap: 8px 20px;
}
.paper-options label {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
