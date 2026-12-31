<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ExternalLink, LocateFixed } from 'lucide-vue-next'
import type { Edition } from '../../domain/paperLinks'
import type { Anchor } from '../../domain/paper'
const props = defineProps<{ edition: Edition; filter: string; shared: string[]; base: string }>()
const fields = computed(() => props.edition.fields)
const url = computed(() => props.base + '/' + props.edition.id + '/preview?v=' + props.edition.n)
const limit = ref(4)
watch(
  () => props.filter,
  () => (limit.value = 4),
)
const position = (a: Anchor) =>
  ['第 ' + a.page + ' 页', a.locator, a.section, a.statistic].filter(Boolean).join(' · ')
const lines = computed(() => {
  const q = props.filter.trim().toLowerCase()
  const anchors = props.edition.anchors
  return anchors
    .map((a, i) => {
      const next = anchors[i + 1]
      const continuation =
        next?.page === a.page &&
        next.start === a.end + 1 &&
        /^(?:95\s*%\s*)?CI\b/i.test(next.excerpt)
          ? next.excerpt
          : ''
      const priority = props.shared.some((v) => a.excerpt.includes(v))
        ? 3
        : a.statistic && /\d/.test(a.excerpt)
          ? 2
          : a.statistic
            ? 1
            : 0
      return { a, continuation, priority }
    })
    .filter(({ a }) => (position(a) + ' ' + a.excerpt).toLowerCase().includes(q))
    .sort((a, b) => b.priority - a.priority)
})
</script>
<template>
  <article class="section evidence">
    <div class="line">
      <span class="tag">{{ fields.kind }}</span>
      <RouterLink :to="url" class="plain"
        >文件 v{{ edition.n }} · 打开原件 <ExternalLink :size="14"
      /></RouterLink>
    </div>
    <h3>{{ fields.title || edition.name }}</h3>
    <p class="caption">
      {{ fields.authors || '作者待核验' }} · {{ fields.venue || '来源待核验' }} ·
      {{
        fields.year && edition.date && !edition.date.startsWith(fields.year)
          ? '卷期年份 ' + fields.year
          : fields.year || '年份待核验'
      }}
    </p>
    <a
      v-if="fields.doi"
      :href="'https://doi.org/' + fields.doi"
      target="_blank"
      rel="noopener noreferrer"
      >{{ fields.doi }} <ExternalLink :size="12"
    /></a>
    <span v-else class="caption">DOI 待核验</span>
    <div class="caption">
      原文线索 {{ lines.length }} 条{{ edition.truncated ? ' · 仅收录前 400 条' : '' }}
    </div>
    <div
      v-for="{ a, continuation } in lines.slice(0, limit)"
      :key="a.page + '-' + a.start"
      class="row"
    >
      <RouterLink
        :to="
          url +
          '&page=' +
          a.page +
          '&anchor=' +
          a.start +
          '&extraction=' +
          edition.extractionId +
          (edition.fingerprint ? '&fingerprint=' + edition.fingerprint : '')
        "
        ><LocateFixed :size="14" />{{ position(a) }}</RouterLink
      >
      <p>{{ a.excerpt }} {{ continuation }}</p>
    </div>
    <p class="subtle caption" v-if="!lines.length">未命中已提取的线索，可打开原件核对全文。</p>
    <button class="action" v-if="limit < lines.length" @click="limit += 8">显示更多</button>
  </article>
</template>
<style scoped>
.evidence {
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-wrap: anywhere;
}
.evidence a:not(.plain) {
  color: var(--kb-accent);
  font-size: 13px;
}
.evidence svg {
  vertical-align: middle;
  margin-right: 4px;
}
.row {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.row a {
  display: block;
  line-height: 1.55;
}
.row p {
  font-size: 14px;
  line-height: 1.6;
  margin: 6px 0;
  font-variant-numeric: tabular-nums;
}
</style>
