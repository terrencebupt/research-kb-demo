<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ remote?: boolean; generating?: boolean }>()
const composing = ref(false)
let timer: number | undefined
onMounted(() => {
  if (props.remote) return
  timer = window.setTimeout(() => (composing.value = true), 350)
})
onBeforeUnmount(() => window.clearTimeout(timer))
</script>

<template>
  <div class="ag-thinking" role="status" aria-live="polite" aria-atomic="true">
    <span>{{
      generating
        ? '正在生成并核对引用'
        : remote
          ? '正在核验证据'
          : composing
            ? '正在整理回答'
            : '正在核对资料'
    }}</span>
    <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
  </div>
</template>

<style scoped>
.ag-thinking,
.dots {
  display: flex;
  align-items: center;
  gap: 9px;
}
.ag-thinking {
  min-height: 34px;
  color: var(--secondary);
  font-size: 14px;
}
.dots {
  gap: 4px;
}
.dots i {
  background: var(--tone);
  border-radius: 50%;
  width: 5px;
  height: 5px;
  opacity: 0.7;
}
@media (prefers-reduced-motion: no-preference) {
  .dots i {
    animation: lift 0.72s ease-in-out infinite;
  }
  .dots i:nth-child(2) {
    animation-delay: 0.11s;
  }
  .dots i:nth-child(3) {
    animation-delay: 0.22s;
  }
}
@keyframes lift {
  0%,
  65%,
  100% {
    opacity: 0.35;
    transform: translateY(1px);
  }
  30% {
    opacity: 1;
    transform: translateY(-3px);
  }
}
</style>
