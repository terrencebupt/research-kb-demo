<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PaperSummary } from '../../application/governance'
import type { paperShelf } from '../../application/paperLinks'
import { roles } from '../../domain/model'
import SurfaceLayer from '../../ui/SurfaceLayer.vue'
type Shelf = Awaited<ReturnType<typeof paperShelf>>
const props = defineProps<{ rows: PaperSummary[]; shelf?: Shelf }>()
const emit = defineEmits<{ select: [string] }>()
const show = ref('')
const visible = computed(
  () => new Map(props.shelf?.editions.filter((e) => e.editable).map((e) => [e.id, e.name])),
)
const links = computed(
  () => props.shelf?.history.filter((h) => h.ids.every((id) => visible.value.has(id))) ?? [],
)
const archive = computed(() => props.shelf?.archive ?? [])
</script>
<template>
  <div class="fields filters caption">
    <span>论文对照</span>
    <button class="text-action" @click="emit('select', 'all')">全部对照 · {{ rows.length }}</button>
    <button
      v-for="c in ['已确认', '无变化', '误报', '证据不足']"
      :key="c"
      v-show="rows.some((r) => r.conclusion === c)"
      class="text-action"
      @click="emit('select', c)"
    >
      {{ c }} · {{ rows.filter((r) => r.conclusion === c).length }}
    </button>
    <span>无变化仅作留档</span>
    <button v-if="shelf" class="text-action push" @click="show = '稿件关联历史'">
      关联历史 · {{ links.length }}
    </button>
    <button v-if="archive.length" class="text-action" @click="show = '历史复核记录'">
      旧依据 · {{ archive.length }}
    </button>
  </div>
  <SurfaceLayer v-if="show && shelf" :title="show" mode="drawer" :width="560" @close="show = ''">
    <div class="stack gov">
      <template v-if="show === '稿件关联历史'">
        <p class="hint">关联、解除与重新匹配单独记录，不增加工单数量。</p>
        <p v-if="!links.length">暂无人工关联记录</p>
        <section v-for="(h, k) in links" :key="h.event || k" class="stack sep">
          <strong
            >{{
              h.decision === 'link'
                ? '确认关联'
                : h.decision === 'separate'
                  ? '解除关联'
                  : '重新匹配'
            }}
            · {{ h.editor }} · {{ h.at.replace('T', ' ') }}
            {{ h.current ? '' : '（旧依据）' }}</strong
          >
          <span>{{
            h.ids
              .map((id, i) => visible.get(id) + (h.revisions?.[i] ? ' · v' + h.revisions[i] : ''))
              .join(' / ')
          }}</span>
          <p>{{ h.basis || '依据未记录' }}</p>
        </section>
      </template>
      <template v-else>
        <p class="hint">以下复核依据已变更，不参与当前判断。</p>
        <section class="stack sep" v-for="(a, k) in archive" :key="k">
          <strong>{{ a.endpoint }} · {{ a.action }}</strong
          >{{ a.documents.join(' / ') }}
          <p>{{ a.at.replace('T', ' ') }} · {{ roles[a.actor] }} · {{ a.note }}</p>
        </section>
      </template>
    </div>
  </SurfaceLayer>
</template>
<style scoped>
.fields {
  flex-wrap: wrap;
}
.stack {
  overflow-wrap: anywhere;
}
</style>
