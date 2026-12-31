<script setup lang="ts">
import { computed, ref } from 'vue'
import { attempt } from '../../domain/documents'
import type { LibraryView, ItemView } from '../../domain/knowledge'
import ConfirmBox from '../../ui/ConfirmBox.vue'
import { useSession } from '../../application/session'
import { runPath, receiptPath, canOpenReceipts, linkedJob } from '../../domain/processing'
import { documentAction } from './library'
const session = useSession()
const props = defineProps<{
  library: LibraryView
  item: ItemView
  detail?: boolean
  receipt?: boolean
}>()
const v = computed(() => props.item.versions?.at(-1)),
  confirm = ref('')
function act(op: 'retry' | 'cancel') {
  const run = op === 'cancel' ? confirm.value : attempt(v.value!)!.id
  confirm.value = ''
  return documentAction(props.library, { op, item: props.item.id, run })
}
</script>
<template>
  <div class="fields">
    <RouterLink
      v-if="
        !receipt &&
        v?.batch &&
        v.source &&
        item.kind === 'file' &&
        item.access >= 4 &&
        canOpenReceipts(library, session.data)
      "
      class="text-action"
      :class="{ 'field-error': v.reason }"
      title="查看本次文档回执"
      :to="receiptPath(library.id, item.id, v.n, v.batch)"
      >{{ item.process }}</RouterLink
    >
    <span v-else :class="{ 'field-error': v?.reason }">{{ item.process }}</span>
    <template v-if="v && item.access >= 4">
      <small class="caption" v-if="detail"
        >v{{ v.n }} · 第 {{ v.attempts.length }} 次 · {{ v.admission }}</small
      >
      <RouterLink
        v-if="
          !receipt &&
          v.flowJob &&
          linkedJob(session.data?.studio.jobs ?? [], library.id, item.id, v)
        "
        :to="runPath + '?job=' + v.flowJob"
        class="text-action"
        >加工记录</RouterLink
      >
      <button
        v-if="!v.held && ['待处理', '解析中'].includes(v.stage)"
        class="text-action"
        @click="confirm = attempt(v)!.id"
      >
        取消处理
      </button>
      <button
        v-if="!v.held && ['处理失败', '已取消'].includes(v.stage)"
        class="text-action"
        @click="act('retry')"
      >
        {{ v.stage === '处理失败' ? '重试' : '重新提交' }}
      </button>
      <small class="field-error" v-if="v.reason">{{ v.reason }}</small>
      <ConfirmBox
        v-if="confirm"
        title="取消处理"
        accept="确认取消"
        @close="confirm = ''"
        @confirm="act('cancel')"
        >将保留原件，后续可手动重新提交。</ConfirmBox
      >
    </template>
  </div>
</template>
