<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useSession } from '../../application/session'
import { reviewDiagnosis, type Assessment } from '../../application/readRetrieval'
import { actions, diagnose, nodeName } from '../../domain/diagnosis'
import { canReplay, diagnosisTask } from '../../domain/diagnosisLab'
import type { Snapshot } from '../../domain/retrievalTrace'
const props = defineProps<{ snapshot: Snapshot; assessment: Assessment }>()
const session = useSession()
const active = ref(''),
  onlyFailed = ref(false)
const labs = computed(() =>
  active.value
    ? diagnosisTask(props.snapshot).map((x) => ({ ...x, assessment: diagnose(x.snapshot) }))
    : [],
)
const shown = computed(() =>
  labs.value.filter((x) => !onlyFailed.value || x.snapshot.generation?.grade?.result === '未通过'),
)
const sample = computed(() => labs.value.find((x) => x.id === active.value))
const inputs = computed(() => {
  const v = sample.value?.snapshot.generation?.nodes[9]?.fields.输入观点
  return Array.isArray(v) ? v : []
})
const result = computed(() => sample.value?.assessment ?? props.assessment.diagnosis)
const history = shallowRef(props.assessment.history)
const reviews = computed(() =>
  history.value.filter((x) => x.sample === (active.value || undefined)),
)
const branch = ref(0),
  decision = ref(actions[0]),
  note = ref(''),
  advice = ref(''),
  error = ref(''),
  busy = ref(false)
watch(active, () => {
  branch.value = 0
  note.value = advice.value = error.value = ''
  decision.value = actions[0]
})
function toggle() {
  onlyFailed.value = !onlyFailed.value
  if (!shown.value.some((x) => x.id === active.value)) active.value = shown.value[0].id
}
async function review() {
  if (busy.value || !session.data?.active) return
  busy.value = true
  error.value = ''
  try {
    history.value = await reviewDiagnosis(session.data.context, props.snapshot.run, {
      version: history.value.length,
      branch: branch.value,
      decision: decision.value,
      note: note.value,
      advice: advice.value,
      sample: active.value || undefined,
    })
    note.value = advice.value = ''
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="diagnosis" aria-label="偏差定位">
    <div class="tools">
      <strong>{{ sample ? '隔离回放' : '执行诊断' }} · {{ result.status }}</strong>
      <button
        v-if="canReplay(snapshot)"
        class="text-action"
        :disabled="busy"
        @click="active = active ? '' : 'diag-v11/T01'"
      >
        {{ active ? '返回原执行' : '运行 8 组诊断对照' }}
      </button>
    </div>
    <template v-if="sample">
      <p>
        diag-v11 · 使用本次候选回放，回答与治理变体为模拟数据，仅核对正式版肺炎主证。不计入原报告。
      </p>
      <div class="tools">
        <button class="action" :aria-pressed="onlyFailed" @click="toggle" :disabled="busy">
          {{ onlyFailed ? '显示全部' : '仅看未通过' }}
        </button>
        <span>当前 {{ shown.length }} / {{ labs.length }} 题</span>
        <button
          v-for="x in shown"
          :key="x.id"
          class="action"
          :aria-pressed="active === x.id"
          :disabled="busy"
          @click="active = x.id"
        >
          {{ x.id.split('/')[1] }}
        </button>
      </div>
      <p>
        <b>{{ sample.id }} · {{ sample.snapshot.generation?.grade?.result }}</b
        >　{{ sample.snapshot.generation?.final }}
      </p>
    </template>
    <p v-if="!result.findings.length">
      {{ result.status === '正常' ? '适用断言通过，未发现可证偏差。' : '等待人工评分。' }}
    </p>
    <div v-for="(f, i) in result.findings" :key="i" class="finding">
      <b>{{ f.kind }} · {{ f.first ? nodeName(f.first) : f.range?.map(nodeName).join(' 至 ') }}</b>
      <span v-if="f.owner">　建议交由{{ f.owner }}复核</span>
      <p>{{ f.fact }} · {{ f.difference }}</p>
      <p>上游核对 · {{ f.upstream }}</p>
      <p v-if="f.missed">漏拦截 · {{ nodeName(f.missed) }}</p>
      <p v-if="f.affected.length">受影响 · {{ f.affected.map(nodeName).join('、') }}</p>
      <p>{{ f.next }}</p>
    </div>
    <details v-if="sample">
      <summary>对照证据</summary>
      <p v-for="n in sample.snapshot.nodes.slice(3)" :key="n.number">
        {{ nodeName(n.number) }} ·
        {{
          n.reason ||
          (n.output.some((x) =>
            sample?.snapshot.generation?.grade?.dependencies?.[0].ids.includes(x.id),
          )
            ? '含正式版主证'
            : '无正式版主证')
        }}
        {{ n.fields.主证稿件 || n.fields.预算 }}
      </p>
      <p>请求输入 · {{ inputs.join(' / ') || '没有可用观点' }}</p>
      <p>输出 · {{ sample.snapshot.generation?.raw }}</p>
      <p>实际引用 · {{ sample.snapshot.generation?.nodes[12]?.fields.实际 }}</p>
    </details>
    <details :key="active">
      <summary>人工复核 · {{ reviews.length }} 条</summary>
      <p v-for="(r, i) in reviews" :key="i">
        {{ r.by }} · {{ new Date(r.at).toLocaleString() }} · {{ r.basis }} → {{ r.decision
        }}<br />{{ r.note }} {{ r.advice }}
      </p>
      <div v-if="assessment.canReview && !snapshot.truncated" class="review">
        <select v-if="result.findings.length > 1" aria-label="复核分支" v-model="branch">
          <option v-for="(f, i) in result.findings" :key="i" :value="i">
            {{ f.fact }} · {{ f.kind }}
          </option>
        </select>
        <select v-model="decision" aria-label="归因裁定">
          <option v-for="x in actions" :key="x">{{ x }}</option>
        </select>
        <textarea
          v-model="note"
          aria-label="复核依据"
          maxlength="500"
          placeholder="填写复核依据（必填）"
        ></textarea>
        <input
          v-model="advice"
          aria-label="处理建议"
          maxlength="500"
          placeholder="修订处理建议（可选）"
        />
        <button class="action" :disabled="busy || !note.trim()" @click="review">
          追加复核记录
        </button>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
    </details>
  </section>
  <p v-if="sample" class="original">
    <b>原执行记录</b> · 下方为原题的评分及 Trace，未计入隔离回放。
  </p>
</template>
<style scoped>
.original {
  padding-top: 10px;
  border-top: 1px solid var(--line, #dfe5ee);
  overflow-wrap: anywhere;
}
.diagnosis {
  margin: 10px 0;
  padding: 12px 14px;
  border: 1px solid var(--line, #dfe5ee);
  background: var(--surface, #fff);
  border-radius: 8px;
  overflow-wrap: anywhere;
  line-height: 1.65;
  min-width: 0;
}
.tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.tools strong {
  margin-right: auto;
}
button[aria-pressed='true'] {
  color: #fff;
  background: #245bba;
}
.finding {
  margin: 9px 0;
  border-left: 3px solid #c38b38;
  padding-left: 10px;
}
p {
  margin: 4px 0;
}
summary {
  cursor: pointer;
  padding-top: 7px;
}
.review {
  display: grid;
  gap: 8px;
  margin-top: 8px;
  grid-template-columns: minmax(0, 1fr);
}
.review > * {
  min-width: 0;
  max-width: 100%;
}
</style>
