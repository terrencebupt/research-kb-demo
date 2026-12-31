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
const library = ref(
  p.book.datasets.find((d) => datasetKey(d) === p.initial)?.library || p.book.datasets[0].library,
)
const sets = computed(() => p.book.datasets.filter((d) => d.library === library.value))
const dataset = ref(p.initial || datasetKey(sets.value[0]))
watch(library, () => {
  dataset.value = datasetKey(sets.value[0])
  mode.value = p.book.targets.some((t) => t.library === library.value && t.app)
    ? '重新执行'
    : '知识调试'
})
const d = computed(() => p.book.datasets.find((v) => datasetKey(v) === dataset.value)!)
const lib = computed(() => p.book.libraries.find((l) => l.id === d.value.library))
const mode = ref<Mode>(
  query.mode === 'debug' || !p.book.targets.some((t) => t.library === library.value && t.app)
    ? '知识调试'
    : '重新执行',
)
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
      (mode.value !== '模拟注入' || !t.retrievalOnly) &&
      t.target.app === target.value?.app &&
      t.target.scope === target.value?.scope &&
      t.target.version === target.value?.version,
  ),
)
const source = ref(''),
  inject = ref(''),
  rules = ref<Dimension[]>(['检索', '回答', '引用'])
const lookup = ref(false)
const object = computed(() =>
  target.value?.app ? '已发布智能体' : lookup.value ? '通用库检索' : '知识库问答',
)
const retrievalOnly = computed(() =>
  reuse.value
    ? !!past.value.find((x) => x.id === source.value)?.retrievalOnly
    : mode.value === '知识调试' && d.value.kind === '制度' && lookup.value,
)
watch(
  [mode, dataset],
  () => {
    lookup.value = false
  },
  { flush: 'sync' },
)
watch(retrievalOnly, (only) => {
  rules.value = only ? ['检索'] : ['检索', '回答', '引用']
})
const online = computed(() => !isPages && !reuse.value && d.value.kind === '科研')
const remote = ref(false),
  generate = ref(false),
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
watch(remote, () => {
  generate.value = false
})
watch(generate, () => {
  approved.value = false
})
const limited = ref(false),
  selection = ref<string[]>([]),
  search = ref('')
const available = computed(() => {
  const ids = reuse.value ? past.value.find((x) => x.id === source.value)?.caseIds : undefined
  return d.value.rows.filter((q) => !ids || ids.includes(q.id))
})
const rows = computed(() =>
  available.value.filter((q) => !limited.value || selection.value.includes(q.id)),
)
watch([dataset, source, mode], () => {
  selection.value = []
  limited.value = false
  search.value = ''
  inject.value = ''
})
watch([rows, target], () => {
  approved.value = false
  if (!rows.value.some((r) => r.id === inject.value)) inject.value = ''
})
function setObject(label: string) {
  mode.value = label === '已发布智能体' ? '重新执行' : '知识调试'
  lookup.value = label === '通用库检索'
}
function start() {
  emit(
    'start',
    {
      dataset: dataset.value,
      retrievalOnly: retrievalOnly.value,
      caseIds: rows.value.map((r) => r.id),
      target: target.value,
      mode: mode.value,
      remote: remote.value,
      generate: remote.value && generate.value,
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
      >评测知识库<select v-model="library">
        <option
          v-for="l in book.libraries.filter((l) => book.datasets.some((d) => d.library === l.id))"
          :key="l.id"
          :value="l.id"
        >
          {{ l.name }} · {{ l.docs.length }} 份
        </option>
      </select></label
    >
    <label v-if="!reuse"
      >评测对象<select
        :value="object"
        @change="setObject(($event.target as HTMLSelectElement).value)"
      >
        <option v-if="book.targets.some((t) => t.library === d.library && t.app)">
          已发布智能体
        </option>
        <template v-if="book.targets.some((t) => t.library === d.library && !t.app)"
          ><option>知识库问答</option>
          <option v-if="d.kind === '制度'">通用库检索</option></template
        >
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
    <label
      >题集版本<select v-model="dataset">
        <option v-for="item in sets" :key="datasetKey(item)" :value="datasetKey(item)">
          {{ item.name }} · v{{ item.version }} · {{ item.rows.length }} 题
        </option>
      </select></label
    >
    <p v-if="!lib?.docs.length" role="alert">
      当前范围没有可用资料。请先发布所需原件，执行仅使用当前库。
    </p>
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
          <option v-for="q in rows" :key="q.id" :value="q.id">{{ q.id }} · {{ q.question }}</option>
        </select></label
      >
    </template>
    <div class="line">
      <strong>执行范围</strong>
      <button class="action" :aria-pressed="!limited" @click="limited = false">全部题目</button>
      <button class="action" :aria-pressed="limited" @click="limited = true">指定题目</button>
      <span>已选 {{ rows.length }} / {{ available.length }} 题</span>
    </div>
    <section class="range" v-if="limited">
      <input
        v-model="search"
        type="search"
        placeholder="搜索题号或问题，例如 B01"
        aria-label="选择题号"
      />
      <div>
        <label
          v-for="q in available.filter((q) =>
            (q.id + ' ' + q.question).toLowerCase().includes(search.trim().toLowerCase()),
          )"
          :key="q.id"
          class="check"
        >
          <input type="checkbox" :value="q.id" v-model="selection" />{{ q.id }}　{{ q.question }}
        </label>
      </div>
      <small v-if="selection.length">{{ rows.map((q) => q.id).join('、') }}</small>
    </section>
    <div class="line">
      <strong>评分规则</strong
      ><label class="check" v-for="r in dimensions" :key="r"
        ><input type="checkbox" :disabled="retrievalOnly" v-model="rules" :value="r" />{{
          r
        }}</label
      >
    </div>
    <p>
      {{
        d.kind === '制度'
          ? '检索核对候选版本，回答需包含全部关键词，引用核对证据版本与原文。'
          : d.rows[0].review
            ? '按人工审核的必答词、禁答词、文件版本及引用位置核对。'
            : '按科研题包核对观点覆盖、稿别与原文落点。'
      }}所有已选项均通过才记为通过。
    </p>
    <div class="callout stack">
      <strong v-if="target"
        >冻结范围 · {{ target.label }} · r{{ target.revision }} · {{ d.name }} v{{
          d.version
        }}</strong
      >
      <small v-if="target"
        >{{ reuse ? (mode === '模拟注入' ? '模拟副本' : '重新判分') : '重新执行' }} ·
        {{ rules.join('、') || '未选择规则' }} ·
        {{
          d.rows[0].review
            ? '独立标准 v' + d.version
            : d.kind === '制度'
              ? '制度规则 v1'
              : 'P6.1 固定回归'
        }}</small
      >
      <label v-if="online" class="check"
        ><input type="checkbox" v-model="remote" />使用服务端模型核验（严格模式）</label
      >
      <template v-if="remote"
        ><label
          >模型职责<select v-model="generate" aria-label="模型职责">
            <option :value="false">证据审核（规则成文）</option>
            <option :value="true">受约束生成（逐段校验）</option>
          </select></label
        >
        <p>
          预计调用 0–{{ rows.length }} 次，仅发送题目及匹配证据{{
            generate ? '和核准表达' : ''
          }}。费用按服务商实际用量结算，当前无单价。失败不会自动降级，重试另计。
        </p>
        <label class="check"
          ><input type="checkbox" v-model="approved" />已了解费用并授权本次调用</label
        >
      </template>
      <p v-else>
        {{
          reuse
            ? mode === '模拟注入'
              ? '隔离模拟，仅更改副本，不修改原成绩。'
              : '使用原交付副本重新判分。查看原报告可直接回放，不产生新成绩。'
            : retrievalOnly
              ? '只检索候选版本，不生成回答。'
              : d.kind === '科研'
                ? '本地证据核验。'
                : '本地规则问答。'
        }}模型调用 0 次 · 费用 0 元
      </p>
    </div>
    <div class="line">
      <button
        class="action primary"
        :disabled="
          busy ||
          !rows.length ||
          (mode === '模拟注入' && !inject) ||
          !rules.length ||
          !target ||
          (reuse && !source) ||
          (remote && !approved)
        "
        @click="start"
      >
        开始评测
      </button>
    </div>
  </section>
</template>

<style scoped>
.range {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  min-width: 0;
}
.range > div {
  max-height: 190px;
  overflow: auto;
}
.range .check {
  white-space: normal;
  padding: 8px 0;
  line-height: 1.6;
}
.range input[type='checkbox'] {
  flex-shrink: 0;
}
.range small {
  overflow-wrap: anywhere;
}
</style>
