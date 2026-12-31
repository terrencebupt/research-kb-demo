<script setup lang="ts">
import DiagnosisPanel from './DiagnosisPanel.vue'
import GenerationTrace from './GenerationTrace.vue'
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { useSession } from '../../application/session'
import { readRetrieval, type TraceRead } from '../../application/readRetrieval'
import { stages, type Fields, type Occurrence } from '../../domain/retrievalTrace'
import type { Execution } from '../../domain/paperExecution'
const props = defineProps<{ run: Execution; generation?: boolean }>()
const session = useSession()
const open = ref(false),
  selected = ref('')
const data = shallowRef<TraceRead>()
const snapshot = computed(() =>
  data.value && 'detail' in data.value ? data.value.detail : undefined,
)
let serial = 0
async function refresh() {
  const token = ++serial
  data.value = undefined
  selected.value = ''
  if (!open.value || !session.data?.active) return
  const result = await readRetrieval(session.data.context, props.run.id, props.run.retrievalVersion)
  if (token === serial) data.value = result
}
watch(
  [
    open,
    () => props.run.id,
    () => session.role,
    () => session.data?.active,
    () => session.data?.seq,
    () => session.data?.traceAccess,
    () => JSON.stringify(session.data?.context),
  ],
  refresh,
  { flush: 'sync' },
)
onBeforeUnmount(() => {
  serial++
})
function label(id: string) {
  const e = snapshot.value?.evidence[id]
  return e
    ? [
        e.edition || e.item,
        'v' + e.v,
        '第 ' + e.page + ' 页',
        e.endpoint,
        [e.metric, e.statistic].filter(Boolean).join(' '),
        e.anchorStart === undefined ? '切片 ' + (e.index + 1) : '行起点 ' + e.anchorStart,
      ]
        .filter(Boolean)
        .join(' · ')
    : '定位未采集'
}
function display(v: Fields[string]) {
  return Array.isArray(v)
    ? v.map((x) => (snapshot.value?.evidence[x] ? label(x) : x)).join(' / ') || '无'
    : typeof v === 'boolean'
      ? v
        ? '是'
        : '否'
      : v
}
function entries(list: Occurrence[]) {
  return list
    .map((x, i) => ({ ...x, rank: i + 1 }))
    .filter((x) => !selected.value || selected.value === x.id)
}
function follow(id: string) {
  selected.value = selected.value === id ? '' : id
}
</script>
<template>
  <details
    :class="generation ? 'generation' : 'retrieval'"
    @toggle="open = ($event.target as HTMLDetailsElement).open"
  >
    <summary>{{ generation ? '生成与评分 · N09–N13' : '检索链路 · N01–N08' }}</summary>
    <DiagnosisPanel
      v-if="snapshot && generation && data && 'assessment' in data && data.assessment"
      :key="snapshot.run"
      :assessment="data.assessment"
      :snapshot="snapshot"
    />
    <GenerationTrace v-if="snapshot && generation" :snapshot="snapshot" />
    <template v-else-if="snapshot">
      <p>
        {{ snapshot.path }} · 第 {{ snapshot.attempt }} 次尝试 · {{ snapshot.policy
        }}<span v-if="run.presentationMs !== undefined">
          · 展示等待 {{ run.presentationMs }} ms（不计入执行）</span
        >
      </p>
      <p v-if="snapshot.retryOf">上次尝试 {{ snapshot.retryOf }}</p>
      <p v-if="snapshot.original">沿用原执行 {{ snapshot.original }}，请查看原回答的检索链路。</p>
      <p v-if="snapshot.truncated" role="alert">{{ snapshot.truncated }}</p>
      <small v-if="!selected && snapshot.nodes[3].output.length"
        >展开节点，点选一条证据可追踪它在 N04–N08 的去向。</small
      >
      <template v-if="selected">
        <button class="text-action" @click="selected = ''">查看全部证据</button>
        <p>追踪 {{ label(selected) }}</p>
        <div class="route">
          <span v-for="n in snapshot.nodes.slice(3)" :key="n.id"
            >N0{{ n.number }} ·
            {{
              n.state !== '完成'
                ? n.state
                : n.output.some((x) => x.id === selected)
                  ? '保留'
                  : n.excluded.some((x) => x.id === selected)
                    ? '排除'
                    : snapshot.truncated
                      ? '未知'
                      : '未出现'
            }}</span
          >
        </div>
        <details>
          <summary>证据标识与文件修订</summary>
          <code>{{ selected }}</code>
        </details>
      </template>
      <details v-for="n in snapshot.nodes" :key="n.id" class="stage">
        <summary>
          <b>N0{{ n.number }}　{{ stages[n.number - 1] }}</b> · {{ n.state
          }}<span v-if="n.state === '完成' && n.number >= 4">
            · {{ n.fields.原输出 ?? n.output.length }} 条{{
              (n.fields.原排除 ?? n.excluded.length)
                ? '，排除 ' + (n.fields.原排除 ?? n.excluded.length) + ' 条'
                : ''
            }}</span
          ><span v-if="n.state !== '跳过'"> · {{ n.ms }} ms</span>
        </summary>
        <p v-if="n.reason">{{ n.error }} {{ n.reason }}</p>
        <div v-for="(v, k) in n.fields" :key="k">
          <template v-if="v !== undefined && v !== ''"
            ><strong>{{ k }}</strong
            >　{{ display(v) }}</template
          >
        </div>
        <p v-if="!n.reason">预期 · {{ n.expected }}<br />实际差异 · {{ n.difference }}</p>
        <div v-for="(list, j) in [n.output, n.excluded]" :key="j">
          <article v-for="x in entries(list)" :key="x.rank">
            <button class="text-action" :aria-pressed="selected === x.id" @click="follow(x.id)">
              {{ j ? '排除' : '#' + x.rank }} · {{ label(x.id) }}
            </button>
            <div>
              {{ x.via }} {{ x.claim }} {{ x.reason }}
              <span v-if="x.score !== undefined">· 分数 {{ x.score }}</span>
            </div>
            <div v-if="x.fact">{{ x.fact }}</div>
            <blockquote v-if="x.excerpt">{{ x.excerpt }}</blockquote>
          </article>
        </div>
        <details>
          <summary>输入、依赖与时间</summary>
          <p>上游 · {{ n.parents.map((x) => x.split('/').at(-1)).join('、') || '起点' }}</p>
          <div v-for="(id, i) in n.input" :key="i">{{ i + 1 }} · {{ label(id) }}</div>
          <p>{{ new Date(n.started).toISOString() }} 至 {{ new Date(n.ended).toISOString() }}</p>
        </details>
      </details>
    </template>
    <p v-else role="status">
      {{
        data?.state === '无权查看'
          ? '无权查看，授权或资料范围已变化。'
          : data
            ? '采集不完整，快照缺失或读取中断，不能据此推断结果。'
            : '正在核验权限与快照…'
      }}
    </p>
  </details>
</template>
<style scoped>
.generation,
.retrieval {
  line-height: 1.75;
  min-width: 0;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  padding: 5px 0;
}
.stage {
  border-top: 1px solid var(--line, #dde3ea);
  padding: 5px 0;
}
article {
  padding: 6px 10px;
  margin: 4px 0;
  background: var(--surface, #fff);
  border-radius: 6px;
}
button {
  text-align: left;
  white-space: normal;
  height: auto;
  line-height: 1.65;
  overflow-wrap: anywhere;
  max-width: 100%;
}
blockquote {
  margin: 4px 0;
  padding-left: 10px;
  border-left: 2px solid var(--line, #dde3ea);
}
.route {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.route span {
  padding: 3px 6px;
  background: var(--surface, #fff);
  border: 1px solid var(--line, #dde3ea);
  border-radius: 5px;
}
code {
  white-space: normal;
}
</style>
