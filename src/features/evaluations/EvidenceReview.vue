<script setup lang="ts">
import { safeText } from '../../domain/retrievalTrace'
import { computed } from 'vue'
import type { Item } from '../../domain/evaluationReport'
import type { Snapshot } from '../../domain/retrievalTrace'
import { originals } from '../../domain/paperSources'
import { describePosition } from '../../domain/paperVerification'
const props = defineProps<{
  item: Item
  snapshot?: Snapshot
  claim: string
  blind: boolean
  replay: boolean
}>()
const emit = defineEmits<{ select: [string]; trace: [number] }>()
const output = computed(() => props.item.attempt?.output)
const paper = computed(() => output.value?.paper)
const rows = computed(() => {
  const g = props.snapshot?.generation
  const recorded = g?.bindings?.map((b) => {
    const proof = paper.value?.proofs?.find((p) => p.id === b.claim)
    const source = output.value?.sources.find((x) => x.path === b.target)
    return {
      id: b.claim,
      text: b.statement,
      expected: b.expected,
      reference: proof?.reference,
      declared: b.declared,
      actual: b.actual,
      link: b.target,
      excerpt: source?.quote,
      error: b.error,
    }
  })
  if (recorded?.length) return recorded
  if (props.replay) {
    const key = g?.grade?.dependencies?.[0]?.key
    const target = paper.value?.targets?.find((x) => x.key === key)
    return [
      {
        id: 'J',
        text: '正式版主证',
        expected: target?.location || target?.label,
        reference: target?.reference,
        declared: '未声明',
        actual: '无引用',
        link: undefined,
        excerpt: undefined,
        error: undefined,
      },
    ]
  }
  return (output.value?.sources ?? []).map((src, i) => {
    const check = paper.value?.verification?.checks[i]
    const gold = props.item.question.review?.anchors[i]
    return {
      id: check?.id ?? '引用 ' + (i + 1),
      text: paper.value?.answer?.facts[i]?.text ?? src.title,
      expected:
        gold?.quote ?? (check ? describePosition(check.expected) : props.item.question.evidence),
      reference: check?.expected?.path ?? gold?.path,
      declared: paper.value?.answer?.facts[i]?.label,
      actual: check
        ? describePosition(check.actual)
        : src.title + ' · v' + src.v + ' · 第 ' + src.page + ' 页',
      link: src.path,
      excerpt: src.quote,
      error: check?.error,
    }
  })
})
const active = computed(() => rows.value.find((x) => x.id === props.claim) ?? rows.value[0])
function allowed(path: string) {
  return Object.values(originals).some((x) => path.startsWith(x + '#page='))
}
const columns = computed(() => {
  const x = active.value
  return x
    ? [
        {
          name: '标准可接受证据',
          text: props.blind ? '提交独立判断后展示' : x.expected,
          link: props.blind ? undefined : x.reference,
        },
        { name: '正文声明', text: x.declared, link: undefined },
        { name: '实际落点', text: x.actual, link: x.link },
      ]
    : []
})
</script>
<template>
  <div v-if="active" class="references">
    <div>
      <button
        v-for="x in rows"
        :key="x.id"
        class="action"
        :aria-pressed="x.id === active.id"
        @click="emit('select', x.id)"
      >
        {{ x.id }}
      </button>
    </div>
    <p>
      <b>{{ active.id }}</b>　{{ safeText(active.text) }}
    </p>
    <div class="triad">
      <section v-for="col in columns" :key="col.name">
        <b>{{ col.name }}</b>
        <p>{{ safeText(col.text || '未采集，无法核实') }}</p>
        <RouterLink
          v-if="col.link?.startsWith('/knowledge/')"
          :to="col.link"
          target="_blank"
          rel="noopener"
          >核验原文 ↗</RouterLink
        >
        <a
          v-else-if="col.link && allowed(col.link)"
          :href="col.link"
          target="_blank"
          rel="noopener noreferrer"
          >核验原文 ↗</a
        >
      </section>
    </div>
    <p v-if="!blind && snapshot?.generation?.grade?.supplement?.claim === active.id">
      {{ snapshot.generation.grade.supplement.revision }} 将
      {{ active.id }} 复核为可选补充。冻结标准和原判保持不变。
    </p>
    <blockquote v-if="active.excerpt">{{ safeText(active.excerpt) }}</blockquote>
    <p v-if="!blind && active.error" class="warn">{{ safeText(active.error) }}</p>
    <button v-if="snapshot" class="action" @click="emit('trace', 12)">查看引用绑定</button>
  </div>
  <p v-else>没有可核对的引用。历史缺失的声明和落点不会推算补齐。</p>
</template>
<style scoped>
.triad {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
section,
blockquote {
  border: 1px solid var(--line);
  padding: 12px;
  border-radius: 8px;
  overflow-wrap: anywhere;
}
blockquote {
  margin: 14px 0;
  background: var(--aside);
}
.action {
  margin: 0 6px 6px 0;
}
button[aria-pressed='true'],
a {
  color: var(--accent);
}
button[aria-pressed='true'] {
  background: #eaf1ff;
}
p {
  margin: 10px 0;
}
.warn {
  color: #aa4127;
}
@container (max-width:730px) {
  .triad {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
