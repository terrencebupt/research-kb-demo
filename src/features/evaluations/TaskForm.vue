<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  dimensions,
  modes,
  type Dimension,
  type Mode,
  type Settings,
  datasetKey,
} from '../../domain/evaluations'
import { isPages } from '../../infra/paths'
import type { Book } from '../../application/evaluations'
const p = defineProps<{ book: Book; initial: string; busy: boolean }>()
const emit = defineEmits<{ start: [Settings, boolean] }>()
const query = useRoute().query
const dataset = ref(p.initial || datasetKey(p.book.datasets[0]))
const d = computed(() => p.book.datasets.find((v) => datasetKey(v) === dataset.value)!)
const lib = computed(() => p.book.libraries.find((l) => l.id === d.value.library))
const mode = ref<Mode>(query.mode === 'debug' ? '知识调试' : '重新执行')
const reuse = computed(() => ['回放评分', '模拟注入'].includes(mode.value))
const targets = computed(() =>
  p.book.targets.filter(
    (t) =>
      t.library === d.value.library && (reuse.value || !!t.app === (mode.value === '重新执行')),
  ),
)
const selected = ref(0)
const target = computed(() => targets.value[selected.value])
const past = computed(() =>
  p.book.tasks.filter(
    (t) =>
      t.dataset === dataset.value &&
      ['已完成', '待评审'].includes(t.state) &&
      t.mode !== '模拟注入' &&
      t.target.app === target.value?.app &&
      t.target.version === target.value?.version,
  ),
)
const source = ref(''),
  inject = ref(''),
  rules = ref<Dimension[]>(['检索', '回答', '引用'])
const online = computed(() => !isPages && !reuse.value && d.value.kind === '科研')
const remote = ref(false),
  approved = ref(false)
watch(
  [dataset, mode],
  () => {
    const preferred = targets.value.findLastIndex((t) => t.app === query.app)
    const apps = new Set(targets.value.map((t) => t.app))
    selected.value = preferred >= 0 ? preferred : apps.size === 1 ? targets.value.length - 1 : -1
    remote.value = false
    inject.value = ''
  },
  { immediate: true },
)
watch(
  [past, remote],
  () => {
    source.value = past.value[0]?.id || ''
    approved.value = false
  },
  { immediate: true },
)
function start() {
  emit(
    'start',
    {
      dataset: dataset.value,
      target: target.value,
      mode: mode.value,
      remote: remote.value,
      rules: [...rules.value],
      source: source.value,
      inject: inject.value,
    },
    approved.value,
  )
  approved.value = false
}
</script>
<template>
  <section class="panel stack">
    <h2>新建任务</h2>
    <label
      >题集版本<select v-model="dataset">
        <option v-for="item in book.datasets" :key="datasetKey(item)" :value="datasetKey(item)">
          {{ item.name }} · v{{ item.version }} · {{ item.rows.length }} 题
        </option>
      </select></label
    >
    <div class="line">
      <button
        v-for="m in modes"
        :key="m"
        class="action"
        :aria-pressed="mode === m"
        @click="mode = m"
      >
        {{ m }}
      </button>
    </div>
    <div class="pair">
      <label
        >执行目标<select v-model="selected">
          <option disabled :value="-1">请选择执行目标</option>
          <option v-for="(t, i) in targets" :key="i" :value="i">{{ t.label }}</option>
        </select></label
      >
      <label
        >资料快照<span>{{ lib?.name }} · r{{ lib?.revision }}</span></label
      >
    </div>
    <p v-if="!targets.length">
      没有可用的执行目标。请发布绑定该资料的对话智能体，或选择有调试权限的知识库。
    </p>
    <template v-if="reuse">
      <label
        >原任务<select v-model="source">
          <option value="" disabled>暂无同版本的可用任务</option>
          <option v-for="v in past" :key="v.id" :value="v.id">
            {{ v.mode }} · {{ new Date(v.started).toLocaleString() }} · {{ v.id.slice(0, 6) }}
          </option>
        </select></label
      >
      <label v-if="mode === '模拟注入'"
        >移除副本中的引用<select v-model="inject">
          <option disabled value="">选择原回答有引用的题目</option>
          <option v-for="q in d.rows" :key="q.id" :value="q.id">
            {{ q.id }} · {{ q.question }}
          </option>
        </select></label
      >
    </template>
    <div class="line">
      <strong>评分规则</strong
      ><label class="check" v-for="r in dimensions" :key="r"
        ><input type="checkbox" v-model="rules" :value="r" />{{ r }}</label
      >
    </div>
    <p>
      {{
        d.kind === '制度'
          ? '检索核对候选版本，回答需包含全部关键词，引用核对证据版本与原文。'
          : '按科研题包核对观点覆盖、稿别与原文落点。'
      }}所有已选项均通过才记为通过。
    </p>
    <div class="callout stack">
      <label v-if="online" class="check"
        ><input type="checkbox" v-model="remote" />使用服务端模型核验（严格模式）</label
      >
      <template v-if="remote">
        <p>
          预计调用 0–{{ d.rows.length }}
          次，仅发送题目及匹配证据。费用按服务商实际用量结算，当前无单价。失败不会自动降级，重试另计。
        </p>
        <label class="check"
          ><input type="checkbox" v-model="approved" />已了解费用并授权本次调用</label
        >
      </template>
      <p v-else>
        {{
          reuse
            ? '读取原任务的回答副本，不重新生成。'
            : d.kind === '科研'
              ? '本地证据核验。'
              : '本地规则问答。'
        }}模型调用 0 次 · 费用 0 元
      </p>
    </div>
    <div class="line">
      <button
        class="action primary"
        :disabled="busy || !rules.length || !target || (reuse && !source) || (remote && !approved)"
        @click="start"
      >
        开始评测
      </button>
    </div>
  </section>
</template>
