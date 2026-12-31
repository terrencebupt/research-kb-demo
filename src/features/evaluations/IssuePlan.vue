<script setup lang="ts">
import type { Plan } from '../../domain/issueReview'
const p = defineProps<{ plan: Plan; locked?: boolean }>()
const emit = defineEmits<{ change: [Plan] }>()
const labels = {
  cause: '归因说明',
  counter: '依据与反证',
  scope: '影响范围',
  acceptance: '验收条件',
}
function set(key: keyof Plan, e: Event) {
  emit('change', { ...p.plan, [key]: (e.target as HTMLTextAreaElement).value })
}
</script>
<template>
  <div class="plan">
    <label v-for="(name, key) in labels" :key="key"
      >{{ name }}
      <textarea
        v-if="!locked"
        rows="2"
        maxlength="500"
        :value="plan[key]"
        @input="set(key, $event)"
      />
      <span v-else>{{ plan[key] }}</span>
    </label>
  </div>
</template>
<style scoped>
.plan {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  gap: 12px;
}
label {
  display: grid;
  gap: 6px;
  color: var(--secondary);
  font-size: 13px;
  line-height: 1.55;
}
textarea,
span {
  width: 100%;
  min-width: 0;
  resize: vertical;
  line-height: 1.6;
  color: var(--ink);
  font-size: 14px;
  overflow-wrap: anywhere;
}
</style>
