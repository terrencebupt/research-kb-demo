<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount, onMounted } from 'vue'
import { ArrowUpRight, RotateCcw, Play } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { runExperiment } from '../../application/evaluations'
import { experiments, type Experiment } from '../../domain/paperFaults'
import { describePosition } from '../../domain/paperVerification'
const props = defineProps<{ run: string }>()
const session = useSession()
const selected = shallowRef<Experiment>(experiments[4])
type Result = Awaited<ReturnType<typeof runExperiment>>
const result = shallowRef<Result>()
const states = ref<Record<string, string>>({})
const busy = ref(false),
  error = ref(''),
  preview = ref(true)
const detected = computed(
  () => Object.values(states.value).filter((v) => v === '已检出' || v === '已恢复').length,
)
const restored = computed(() => Object.values(states.value).filter((v) => v === '已恢复').length)
let sequence = 0
onBeforeUnmount(() => sequence++)
async function execute(x: Experiment, mode: '查看' | '注入' | '恢复') {
  const seq = ++sequence
  selected.value = x
  preview.value = mode === '查看'
  error.value = ''
  result.value = undefined
  busy.value = true
  try {
    const r = await runExperiment(session.data!.context, props.run, x.code, mode !== '注入')
    if (seq !== sequence) return
    result.value = r
    if (!preview.value)
      states.value[x.code] = r.success ? (r.restore ? '已恢复' : '已检出') : '复核异常'
  } catch (e) {
    if (seq === sequence) {
      error.value = (e as Error).message
      delete states.value[x.code]
    }
  } finally {
    if (seq === sequence) busy.value = false
  }
}
onMounted(() => execute(selected.value, '查看'))
</script>
<template>
  <div class="faults">
    <div class="heading">
      <h2>错引验证</h2>
      <b aria-live="polite">已检出 {{ detected }} / 6　已恢复 {{ restored }} / 6</b>
    </div>
    <p>按本任务的资料范围执行本地规则。每次只修改一份临时副本，结果不计入正式评分。</p>
    <div class="lab">
      <div class="experiment-list" role="group" aria-label="故障副本">
        <button
          v-for="x in experiments"
          :key="x.code"
          :aria-pressed="x.code === selected.code"
          @click="execute(x, states[x.code] === '已检出' ? '注入' : '查看')"
        >
          <span
            ><b>{{ x.code }}</b> · 基题 {{ x.base
            }}<small>{{ states[x.code] || '待验证' }}</small></span
          >
          {{ x.title }}
        </button>
      </div>
      <div class="detail">
        <div class="heading">
          <h3>故障 {{ selected.code }} · {{ selected.title }}</h3>
          <button
            v-if="result && !preview && !result.restore"
            class="action primary"
            @click="execute(selected, '恢复')"
          >
            <RotateCcw />恢复并复跑
          </button>
          <button
            v-else
            class="action primary"
            :disabled="busy"
            @click="execute(selected, error ? '查看' : '注入')"
          >
            <Play />{{ error ? '重试' : busy ? '核验中' : '注入并验证' }}
          </button>
        </div>
        <p role="alert" v-if="error">{{ error }}</p>
        <template v-if="result">
          <p>基题 {{ selected.base }}　{{ result.question }}</p>
          <div class="claim">
            <b>{{ result.original.check.id }} · {{ result.label }}</b>
            <div>{{ result.claim }}</div>
          </div>
          <div
            role="status"
            :class="['result', { alert: !preview && (!result.success || !result.restore) }]"
          >
            {{
              preview
                ? '原答核验通过'
                : !result.success
                  ? '复核异常'
                  : result.restore
                    ? '已恢复 · 复跑通过'
                    : '已检出 · ' + result.copy.errors.join('、')
            }}　
            <span v-if="preview || !result.success">预期检出 · {{ selected.expected }}</span>
            <span v-if="!result.success"
              >　实际 · {{ result.copy.errors.join('、') || '未检出' }}</span
            >
          </div>
          <div class="gold" v-if="result.original.check.expected">
            <b>预期原文</b>　{{ describePosition(result.original.check.expected) }}
            <RouterLink
              v-if="result.original.check.expected.path.startsWith('/knowledge/')"
              class="text-action"
              :to="result.original.check.expected.path"
              target="_blank"
              rel="noopener"
              >打开预期原文 ↗</RouterLink
            >
            <a
              v-else
              class="text-action"
              :href="result.original.check.expected.path"
              target="_blank"
              rel="noopener noreferrer"
              >打开预期原文 ↗</a
            >
          </div>
          <div class="pair" :class="{ single: preview }">
            <section
              v-for="(sample, i) in preview ? [result.original] : [result.original, result.copy]"
              :key="i"
            >
              <h4>{{ i ? (result.restore ? '恢复副本' : '故障副本') : '正确副本' }}</h4>
              <article :class="{ mismatch: sample.errors.length > 0 }">
                <div v-if="selected.code === 'F04'" class="notice">
                  {{ sample.summary }}
                  <p>{{ sample.notice.join(' ') || '缺少撤回提示' }}</p>
                  <p>{{ sample.withdrawal || '缺少撤回依据' }}</p>
                  <p v-if="sample.noticeSource">{{ describePosition(sample.noticeSource) }}</p>
                </div>
                <template
                  v-for="(title, k) in {
                    actual: '实际落点',
                    declared: '引用标注',
                  }"
                  :key="k"
                >
                  <b>{{ title }}</b>
                  <p>
                    {{
                      !sample.check[k] && sample.check.error === '缺引'
                        ? '已移除'
                        : describePosition(sample.check[k])
                    }}
                  </p>
                  <template v-if="sample.check[k] && k !== 'declared'">
                    <RouterLink
                      v-if="sample.check[k]!.path.startsWith('/knowledge/')"
                      class="text-action"
                      :to="sample.check[k]!.path"
                      target="_blank"
                      rel="noopener"
                      >打开{{ title }}<ArrowUpRight :size="14"
                    /></RouterLink>
                    <a
                      v-else
                      class="text-action"
                      :href="sample.check[k]!.path"
                      target="_blank"
                      rel="noopener noreferrer"
                      >打开{{ title }}<ArrowUpRight :size="14"
                    /></a>
                  </template>
                </template>
              </article>
            </section>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
<style scoped>
.faults {
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
h2 {
  font-size: 18px;
}
h3 {
  font-size: 16px;
}
.faults p,
.experiment-list span {
  color: var(--secondary);
}
.heading,
.experiment-list span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.heading {
  margin-bottom: 6px;
}
.lab,
.pair {
  display: grid;
  gap: 14px;
  grid-template-columns: 255px minmax(0, 1fr);
  margin-top: 16px;
}
.experiment-list,
.detail,
section {
  border: 1px solid var(--line);
  border-radius: 12px;
  min-width: 0;
}
.experiment-list {
  align-self: start;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow: hidden;
}
.experiment-list button {
  width: 100%;
  display: block;
  text-align: left;
  padding: 12px 14px;
  border-left: 3px solid transparent;
}
.experiment-list button + button {
  border-top: 1px solid var(--line);
}
.experiment-list button[aria-pressed='true'] {
  background: #eef5ff;
  border-left-color: var(--accent);
  color: var(--accent);
}
.experiment-list span {
  justify-content: flex-start;
  font-size: 13px;
  gap: 5px;
  margin-bottom: 4px;
}
.experiment-list small {
  margin-left: auto;
}
.detail {
  padding: 18px;
}
.claim,
.result,
section {
  padding: 9px 13px;
  border-radius: 9px;
}
.claim {
  background: #f5f7fa;
  margin: 10px 0;
}
.result {
  background: #ebf8f3;
  color: #14694d;
}
.result.alert {
  background: #fff1e9;
  color: #a24214;
}
.pair {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.gold {
  font-size: 13px;
  margin-top: 12px;
}
.gold a {
  display: inline-block;
  margin-left: 6px;
}
.mismatch > b:first-of-type,
.mismatch > b:first-of-type + p,
.mismatch .notice p {
  color: #a24214;
  font-weight: 600;
}
section:has(.mismatch) {
  border-color: #efc6ac;
  background: #fffbf7;
}
.single {
  grid-template-columns: 1fr;
}
article > b {
  display: block;
  margin-top: 10px;
  font-size: 13px;
}
article {
  font-size: 13px;
}
article a {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.notice {
  margin-top: 10px;
}
@media (max-width: 950px) {
  .lab,
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
  .experiment-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .experiment-list button {
    padding: 8px;
    font-size: 12px;
  }
  .experiment-list span {
    font-size: 11px;
  }
  .detail {
    padding: 12px;
  }
}
</style>
