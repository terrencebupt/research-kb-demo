<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { aggregate51, definitions51, summarize, buckets, type Analysis } from '../../domain/cohort'
import { readGroup } from '../../application/readRetrieval'
import { useSession } from '../../application/session'
import type { Item } from '../../domain/evaluationReport'
import type { Snapshot } from '../../domain/retrievalTrace'
import { nodeName } from '../../domain/diagnosis'
import { safeText } from '../../domain/retrievalTrace'
const props = defineProps<{
  task: string
  items: Item[]
  samples?: { id: string; snapshot: Snapshot }[]
  restore?: string
}>()
const emit = defineEmits<{ drill: [id: string, n: number, state: string] }>()
const session = useSession()
const opened = ref(!!props.restore),
  busy = ref(false),
  error = ref(false),
  rows = shallowRef<Analysis[]>([])
const token = ref(0)
const state = typeof props.restore === 'string' ? props.restore.split('|') : []
const axis = ref(Number(state[0]) || 0),
  selection = ref(state[1] || ''),
  part = ref(state[2] || '全部')
const count = computed(() => props.samples?.length ?? props.items.length)
watch(
  () => [
    opened.value,
    token.value,
    props.samples,
    props.items.map((x) => x.attempt?.id).join(),
    session.data?.traceAccess,
    session.data?.authRevision,
  ],
  async (_, __, cleanup) => {
    let stale = false
    cleanup(() => {
      stale = true
    })
    rows.value = []
    if (!opened.value || !session.data) return
    busy.value = true
    error.value = false
    try {
      const inputs = props.items.map((item) => {
        const a = item.attempt
        const e = a?.output?.checksTrace ?? a?.output?.trace ?? a?.failure
        return { id: e?.id ?? '', version: e?.retrievalVersion }
      })
      const reads = inputs.some((x) => x.version)
        ? await readGroup(session.data.context, props.task, inputs)
        : inputs.map(() => ({ state: '未采集' as const }))
      if (stale) return
      rows.value = props.samples
        ? props.samples.map((x) =>
            summarize({
              id: x.id,
              status: x.snapshot.generation?.grade?.result ?? '未判',
              sample: x.snapshot,
              read: reads[0],
            }),
          )
        : props.items.map((item, i) =>
            summarize({ id: item.row.id, status: item.row.status, item, read: reads[i] }),
          )
    } catch {
      if (!stale) error.value = true
    } finally {
      if (!stale) busy.value = false
    }
  },
  { immediate: true },
)
const report = computed(() => aggregate51(rows.value))
const group = computed(() => report.value.groups[axis.value] ?? report.value.groups[0])
const metric = computed(() => report.value.metrics.find((m) => m.name === selection.value))
const units = computed(
  () =>
    metric.value?.units.filter((x) => part.value === '全部' || x.bucket === part.value) ??
    group.value.clusters.find(([key]) => key === selection.value)?.[1] ??
    [],
)
function pick(v: string) {
  selection.value = v
  part.value = '全部'
}
</script>
<template>
  <section class="cohort" aria-label="跨题分析">
    <div class="row">
      <button class="toggle" :aria-expanded="opened" @click="opened = !opened">
        {{ opened ? '收起跨题分析' : '跨题分析' }} · {{ count }} 题
      </button>
      <span
        >{{ samples ? '隔离回放，单独统计' : '当前筛选 · 当前任务' }} ·
        首个偏差、证据流转与人工改判</span
      >
      <button v-if="opened" class="text-action" :disabled="busy" @click="token++">刷新记录</button>
    </div>
    <template v-if="opened">
      <p v-if="busy" role="status">正在核对冻结记录…</p>
      <p v-else-if="error" role="alert">当前无法核对执行记录，请刷新报告并检查权限。</p>
      <template v-else>
        <div class="row">
          <strong>异常分布</strong>
          <select aria-label="异常分组" v-model="axis" @change="pick('')">
            <option v-for="(g, i) in report.groups" :value="i" :key="g.name">{{ g.name }}</option>
          </select>
          <span>未通过与执行失败按题去重。并行偏差可分属多组，论文版本按题目要求统计。</span>
        </div>
        <div class="row">
          <button
            v-for="[key, list] in group.clusters"
            :key="key"
            class="pill"
            :aria-pressed="selection === key"
            @click="pick(key)"
          >
            {{ key }} · {{ list.length }} 题
          </button>
          <span v-if="!group.clusters.length">当前范围无异常题</span>
        </div>
        <div class="grid51">
          <button
            v-for="m in report.metrics"
            :key="m.name"
            :aria-pressed="selection === m.name"
            @click="pick(m.name)"
          >
            <strong>{{ m.name }}</strong><b>{{ m.total ? m.hit + ' / ' + m.total : '不适用' }}</b>
            <small>未知 {{ m.unknown }} · 排除 {{ m.excluded }}</small>
          </button>
        </div>
        <p>
          点击指标核对分子和分母。观点与落点分别按观点、链接计数，无明细时按题列出缺口。其他指标按题计数。
        </p>
        <div v-if="selection" class="breakdown">
          <div class="row">
            <strong>{{ selection }}</strong>
            <select v-if="metric" v-model="part" aria-label="统计明细">
              <option>全部</option>
              <option v-for="b in buckets" :key="b" :value="b">
                {{ b }} · {{ metric.units.filter((x) => x.bucket === b).length }}
              </option>
            </select>
            <span>{{ units.length }} 条记录</span
            ><button class="text-action" @click="pick('')">收起明细</button>
          </div>
          <p v-if="metric">{{ definitions51[metric.name] }} 合格分母 = 分子 + 未命中。</p>
          <div class="records">
            <button
              v-for="(u, i) in units"
              :key="i"
              @click="emit('drill', u.id, u.step, [axis, selection, part].join('|'))"
            >
              <b>{{ u.id.split('/').at(-1) }}</b><span
                >{{ 'bucket' in u ? u.bucket + ' · ' : '' }}{{ safeText(u.label) }}</span
              ><strong>{{ nodeName(u.step) }} ›</strong>
            </button>
          </div>
        </div>
      </template></template
    >
  </section>
</template>
<style scoped>
.cohort {
  border: 1px solid #dbe4ef;
  border-radius: 10px;
  padding: 12px 16px;
  display: grid;
  gap: 12px;
  color: #52647c;
  font-size: 13px;
  min-width: 0;
  background: #f8fafe;
}
.row {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.row strong,
.grid51 strong {
  color: #23354b;
}
.cohort button {
  cursor: pointer;
  color: #2159a8;
}
.toggle {
  border: 0;
  background: transparent;
  font-weight: 650;
  padding: 3px 0;
}
.pill,
.grid51 button,
.row select {
  background: white;
  border: 1px solid #d7e2f1;
  border-radius: 7px;
  padding: 7px 10px;
}
.grid51 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
  gap: 8px;
}
.grid51 button {
  display: grid;
  gap: 4px;
  text-align: left;
}
.grid51 b {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}
.grid51 small {
  color: #536780;
}
.cohort [aria-pressed='true'],
.grid51 button:hover,
.records button:hover {
  background: #eef5ff;
  border-color: #4782d9;
}
.cohort p {
  margin: 0;
  line-height: 1.65;
}
.breakdown {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.records {
  max-height: 270px;
  overflow: auto;
}
.records button {
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  width: 100%;
  padding: 10px;
  background: white;
  border: 0;
  border-bottom: 1px solid #e3e9f1;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.records span {
  flex: 1 1 130px;
  color: #344862;
}
</style>
