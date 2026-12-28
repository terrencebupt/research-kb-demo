<script setup>
import { ref, computed, watch } from 'vue'
import {
  Play,
  RotateCcw,
  CircleCheck,
  ArrowRight,
  TriangleAlert,
  FlaskConical,
  Info,
  Download,
} from 'lucide-vue-next'
import { ask } from './client.mjs'
import { cases, faults, types, errors, execute, evaluateModel } from './evaluation.mjs'
import { aggregate } from './quality.mjs'
import { sourceFor } from './data.mjs'
const emit = defineEmits(['read', 'explain', 'running'])
const props = defineProps({ online: Boolean, provider: String })
const progress = ref(0),
  reason = ref('')
let ctrl
watch(
  () => props.online,
  () => {
    results.value = null
    reason.value = ''
    setTab('normal')
  },
)
const tab = ref('normal'),
  selected = ref(0),
  results = ref(),
  running = ref(false)
const bad = computed(() => tab.value === 'bad')
const definitions = computed(() => (bad.value ? faults : cases))
const rows = computed(() =>
  definitions.value.map((d, i) => ({
    id: d.id,
    question: bad.value ? errors[d.expected_error] : d.question,
    kind: bad.value ? d.base_case : types[d.action],
    result: results.value?.[tab.value][i],
  })),
)
const selectedRow = computed(() => rows.value[selected.value])
const target = computed(() =>
  bad.value ? cases.find((c) => c.id === faults[selected.value].base_case) : cases[selected.value],
)
const stats = computed(() => {
  const r = results.value
  const q = aggregate(r?.normal || [])
  const metric = ([a, b]) => (b ? a + ' / ' + b : '—')
  return [
    ['回答通过', metric(q.answer)],
    ['原始意图匹配', metric(q.intent)],
    ['逐条引用正确', metric(q.citations)],
    ['差异提示完整', metric(q.warnings)],
  ]
})
function passed(result) {
  return bad.value ? result.pass : result.quality.answer
}
function setTab(t) {
  tab.value = t
  selected.value = 0
}
async function run() {
  if (running.value) return
  if (
    props.online &&
    !window.confirm(
      '将调用 ' + props.provider + ' 完成 20 道公开样例的评测，可能产生 API 费用。继续吗？',
    )
  )
    return
  running.value = true
  emit('running', true)
  results.value = null
  progress.value = 0
  reason.value = ''
  ctrl = new AbortController()
  try {
    const data = props.online
      ? await evaluateModel(ask, ctrl.signal, (n) => (progress.value = n))
      : execute()
    results.value = { scope: '本地规则检查', ...data, createdAt: new Date().toISOString() }
  } catch (e) {
    reason.value = e.message
  } finally {
    running.value = false
    emit('running', false)
  }
}
function save() {
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          {
            metrics: aggregate(results.value.normal),
            review: '结构化字段，未独立复核',
            ...results.value,
          },
          null,
          2,
        ),
      ],
      {
        type: 'application/json',
      },
    ),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'research-evaluation.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
</script>
<template>
  <section class="scrollview">
    <div class="eval">
      <div class="titleline">
        <h2>引用准确性评测</h2>
        <span class="grow"></span
        ><button v-if="results" class="action" @click="save" title="导出 JSON 报告">
          <Download /><span class="desktop">导出报告</span></button
        ><button class="action solid" :disabled="running" @click="run">
          <RotateCcw v-if="results" /><Play v-else />{{
            running ? '检查中…' : results ? '重新评测' : '运行评测'
          }}
        </button>
      </div>
      <p class="sub">
        {{ online ? '模型 · ' + provider : '本地规则检查' }} · 2 项研究 · 20 道问答 · 6 项故障注入
      </p>
      <p v-if="running && online" role="status">
        已检查 {{ progress }} / 20　<button class="stop-eval" @click="ctrl.abort()">
          停止评测
        </button>
      </p>
      <p v-if="reason" class="redbox" role="alert">{{ reason }}</p>
      <p v-if="online && results" class="sub">
        请求失败 {{ results.normal.filter((r) => r.output.category === 'request').length }} 次 ·
        格式异常 {{ results.normal.filter((r) => r.output.category === 'format').length }} 次 ·
        证据校验拦截 {{ results.normal.filter((r) => r.output.category === 'blocked').length }} 次。
        上述情况均计入未通过，不使用本地答案替代。故障注入单独使用本地样例。
      </p>
      <div class="stats">
        <div v-for="s in stats" :key="s[0]">
          <small>{{ s[0] }}</small><b>{{ s[1] }}</b>
        </div>
      </div>
      <p class="sub" v-if="results">
        必需观点覆盖 {{ aggregate(results.normal).coverage.join(' / ') }}　·　原严格口径
        {{ results.normal.filter((x) => x.pass).length }} / 20　·　注入错误检出
        {{ results.bad.filter((x) => x.pass).length }} / 6
      </p>
      <div class="tabs">
        <button :class="{ on: !bad }" @click="setTab('normal')">问答样例 <small>20</small></button
        ><button :class="{ on: bad }" @click="setTab('bad')">故障注入 <small>6</small></button>
      </div>
      <p class="sub" v-if="bad">在规则回答中人为替换或移除一条证据，检查系统能否识别预期错误。</p>
      <div class="evalbody">
        <div class="caseList">
          <button
            v-for="(r, i) in rows"
            :key="r.id"
            @click="selected = i"
            :class="{ picked: selected === i }"
          >
            <div class="line">
              <small>{{ r.id }} · {{ r.kind }}</small
              ><span class="grow"></span
              ><small v-if="r.result" :class="passed(r.result) ? 'green' : 'red'">{{
                passed(r.result) ? (bad ? '已检出' : '通过') : '未通过'
              }}</small
              ><small v-else>待运行</small>
            </div>
            <span>{{ r.question }}</span>
          </button>
        </div>
        <div class="caseBody" :key="selectedRow.id">
          <small
            >{{ selectedRow.id }} ·
            {{ bad ? '故障注入 / ' + selectedRow.question : types[target.action] }}</small
          >
          <h3>{{ target.question }}</h3>
          <p class="sub" v-if="target.prior">
            前置问题 · {{ cases.find((x) => x.id === target.prior).question }}
          </p>
          <p class="sub" v-if="target.remove">运行条件 · 屏蔽证据 {{ target.remove.join('、') }}</p>
          <div class="mutation" v-if="bad">
            <TriangleAlert :size="15" />模拟{{ selectedRow.question }}　{{
              faults[selected].source
            }}
            → {{ faults[selected].replace_with || '移除' }}
            <p v-if="faults[selected].id === 'F05'">保留原标签，仅改变点击后的目标。</p>
          </div>
          <h4>预期行为</h4>
          <p>{{ target.expect }}</p>
          <h4>需人工复核的错误表述</h4>
          <p>{{ target.forbid }}</p>
          <template v-if="selectedRow.result">
            <div v-if="!bad" class="note-detail">
              <div>
                原始意图 {{ types[selectedRow.result.quality.rawAction] || '未取得' }} · 预期
                {{ types[target.action] }} ·
                {{ selectedRow.result.quality.intent ? '匹配' : '未匹配' }}
              </div>
              <div v-if="selectedRow.result.output.addedFacts?.length">
                系统补充 {{ selectedRow.result.output.addedFacts.join('、') }}
              </div>
              <div v-if="selectedRow.result.quality.reasons.length" class="red">
                {{ selectedRow.result.quality.reasons.join('、') }}
              </div>
            </div>
            <div class="verdict" :class="{ fail: !passed(selectedRow.result) }">
              <component
                :is="passed(selectedRow.result) ? CircleCheck : TriangleAlert"
                :size="16"
              />{{
                passed(selectedRow.result)
                  ? bad
                    ? '已检出 · ' + selectedRow.question
                    : '回答通过'
                  : '未通过'
              }}
            </div>
            <p v-if="selectedRow.result.errors.includes('scope')" class="red">
              混入了指定版本以外的研究数据。
            </p>
            <p v-if="selectedRow.result.errors.includes('order')" class="red">
              总体结论应先给出正式版结果。
            </p>
            <p v-if="selectedRow.result.errors.includes('extra')" class="red">
              回答包含本题未允许的版本或观点。
            </p>
            <div v-for="check of selectedRow.result.checks" :key="check.key" class="checkline">
              <div class="line">
                <strong>{{ check.exp.measure }}</strong><span class="grow"></span
                ><small :class="check.error ? 'red' : 'green'">{{
                  errors[check.error] || '匹配'
                }}</small>
              </div>
              <div class="match">
                <span
                  >预期
                  <button @click="$emit('read', check.ideal)">
                    {{ check.ideal }} · {{ sourceFor(check.ideal).name }}
                  </button></span
                ><ArrowRight :size="14" /><span
                  >实际
                  <button v-if="check.actual" @click="$emit('read', check.actual)">
                    {{ check.actual }} · {{ sourceFor(check.actual).name }}</button
                  ><b v-else>缺失</b></span
                >
              </div>
            </div>
            <h4>
              {{ bad || !online ? '规则回答' : '模型回答' }} {{ selectedRow.result.output.model }}
            </h4>
            <small v-if="selectedRow.result.output.elapsed"
              >{{ selectedRow.result.output.elapsed }} ms ·
              {{ selectedRow.result.output.tokens ?? '—' }} tokens</small
            >
            <div
              class="red"
              v-if="!passed(selectedRow.result) && selectedRow.result.errors.includes('mode')"
            >
              应答策略、版本差异类型或研究范围不匹配
            </div>
            <p>
              {{ selectedRow.result.output.message }}
              <template v-for="cl in selectedRow.result.output.claims" :key="cl.id + cl.measure"
                >{{ cl.text
                }}<button class="inline" v-if="cl.id" @click="$emit('read', cl.dest)">
                  [{{ cl.id }}]
                </button>
              </template>
            </p>
          </template>
          <div class="muted" v-else>
            <FlaskConical :size="18" />运行评测后，查看预期与实际引用。
          </div>
        </div>
      </div>
      <button class="footnote" @click="$emit('explain')">
        <Info :size="14" />评测仅核对样例的结构化字段。查看评测范围
      </button>
    </div>
  </section>
</template>
