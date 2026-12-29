<script setup lang="ts">
import { computed } from 'vue'
import type { Item } from '../../domain/evaluationReport'
import { refKey } from '../../domain/evaluations'
import { points } from '../../domain/evaluationReport'
import { originals } from '../../domain/paperSources'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
const props = defineProps<{ item: Item; anchor?: string }>()
const task = computed(() => props.item.report.task)
const c = computed(() => props.item.question)
const trial = computed(() => c.value.trial)
const a = computed(() => props.item.attempt)
const out = computed(() => a.value?.output)
const paper = computed(() => out.value?.paper)
const trace = computed(() => out.value?.trace ?? a.value?.failure)
const supplement = computed(() =>
  out.value?.sources.length === paper.value?.links ? paper.value?.review : undefined,
)
const claims = computed(() =>
  paper.value?.answer?.facts.map((f, i) => ({
    f,
    src: out.value?.sources[i],
    proof: paper.value?.proofs?.[i],
  })),
)
const summary = computed(() =>
  ['观点覆盖', '引用正确', '原文落点'].map((name, i) => {
    const list = points(props.item, (['观点覆盖', '引用正确', '原文落点'] as const)[i])
    return (
      name + ' ' + (list.length ? list.filter((x) => x.hit).length + '/' + list.length : '未测')
    )
  }),
)
function publicLink(path: string) {
  return Object.values(originals).some((url) => path.startsWith(url + '#page='))
}
</script>
<template>
  <article class="snapshot" :data-case="c.id">
    <header>
      <b>{{ task.name }} · {{ item.report.legacy ? '科研批次' : 'v' + task.version }}</b
      ><strong>{{ item.row.status }}</strong>
    </header>
    <p>
      {{ task.target.label }} · {{ task.target.library }} r{{ task.target.revision }} ·
      {{ item.report.legacy ? '科研回归' : task.mode }} ·
      {{ task.remote ? '严格模型核验' : '无新增模型调用' }}
    </p>
    <p>
      {{ task.policy }} · {{ task.rules.join('、') }} ·
      {{ new Date(task.started).toLocaleString() }}
    </p>
    <small
      >任务 {{ task.id }}<span v-if="task.source"> · 来源 {{ task.source }}</span></small
    >
    <p v-if="a?.started">
      本次尝试 · {{ new Date(a.started).toLocaleString() }} ·
      {{ a.ended !== undefined ? a.ended - a.started + ' ms' : '耗时见执行记录' }}
    </p>
    <p v-if="!item.report.legacy">
      目标配置 · {{ task.target.model }} · {{ task.target.app || '知识库'
      }}<span v-if="task.target.version"> · a{{ task.target.version }}</span>
    </p>
    <h3>问题与范围</h3>
    <p class="question">{{ c.question }}</p>
    <template v-if="trial">
      <p>
        研究范围 · {{ trial.selected || '未指定' }} ·
        {{ paper?.answer?.basis?.range || '未记录限定范围' }}
      </p>
      <div class="note prior" v-if="trial.previous">
        <p>上轮问题 · {{ trial.previous }}</p>
        <p>
          上轮回答未采集。{{
            paper?.priorScope
              ? '已保存上轮范围 · ' +
                [paper.priorScope.work, paper.priorScope.endpoint, paper.priorScope.metric]
                  .filter(Boolean)
                  .join(' / ')
              : '上轮结构化范围未采集。'
          }}
        </p>
      </div>
      <p class="note mask" v-if="trial.remove.length">模拟屏蔽 · {{ trial.remove.join('、') }}</p>
    </template>
    <h3>完整回答</h3>
    <p v-if="out" class="full-answer">{{ out.text }}</p>
    <p v-else class="note">{{ a?.error || '本题暂无回答记录' }}</p>
    <h3>评分依据</h3>
    <p class="checks">
      <span v-for="(pass, label) in a?.checks" :key="label" :class="{ bad: !pass }"
        >{{ label }} · {{ pass ? '通过' : '未通过' }}</span
      >
    </p>
    <p v-if="a?.review">人工评审 · {{ a.review.note }}</p>
    <template v-if="trial">
      <p v-if="paper" class="scores">
        {{ summary.join(' · ') }} · {{ paper.wrongVersion ? '版本不符' : '未检出版本不符' }}
      </p>
      <p v-if="trial.original">{{ trial.original.expect }}</p>
      <p v-if="!trial.required.length">本题无必答观点，按应答策略核验。</p>
      <p
        v-for="k in trial.required"
        :key="k"
        class="required"
        :class="{ focused: anchor === 'expected-' + k }"
        :data-anchor="'expected-' + k"
      >
        {{ paper ? (paper.missing.includes(k) ? '缺失' : '覆盖') : '未测' }} ·
        {{ paper?.targets?.find((t) => t.key === k)?.label || k }}
        <a
          v-for="t in paper?.targets?.filter(
            (t) => t.key === k && t.reference && publicLink(t.reference),
          )"
          :key="t.key"
          :href="t.reference"
          target="_blank"
          rel="noopener noreferrer"
        >
          核验预期原文 ↗</a
        >
      </p>
      <p v-if="paper?.issues.length" class="bad">{{ paper.issues.join('、') }}</p>
      <p v-if="paper && !paper.proofs">历史记录未采集逐条判定，仅展示已有证据。</p>
      <div class="note" v-if="supplement">
        <b>标注遗漏 · {{ supplement.claim }} 为可选观点</b>
        <p>冻结 {{ task.policy }} · 引用 {{ paper?.correct }}/{{ paper?.cited }} · 未通过</p>
        <p>
          补标 {{ supplement.revision }} · 引用 {{ supplement.correct }}/{{ supplement.cited }} ·
          复核通过
        </p>
        <p>预印本第 21 页 aRR 0.62，95% CI 0.33 至 1.18。复核沿用原回答，不改变冻结评分。</p>
      </div>
      <h3>观点与引用 · {{ claims?.length ?? '未测' }}</h3>
      <p v-if="claims?.length === 0">无观点输出，未生成引用。</p>
      <section
        v-for="{ f, src, proof } in claims"
        :key="f.id"
        class="claim"
        :class="{ focused: anchor === 'claim-' + f.id }"
        :data-anchor="'claim-' + f.id"
      >
        <b>{{ f.id }} · {{ f.text }}</b>
        <p>
          预期引用 · {{ proof?.label || '未采集逐条标注'
          }}<template v-if="supplement?.claim === f.id">
            · {{ supplement.revision }} 补标 A.pre.v1 第 21 页</template
          >
        </p>
        <a
          v-if="proof?.reference && publicLink(proof.reference)"
          class="reference"
          :href="proof.reference"
          target="_blank"
          rel="noopener noreferrer"
          >核验预期原文 ↗</a
        >
        <template v-if="src">
          <p>实际引用 · {{ f.label }} · {{ src.title }} · v{{ src.v }} · 第 {{ src.page }} 页</p>
          <blockquote>{{ src.quote }}</blockquote>
          <a v-if="publicLink(src.path)" :href="src.path" rel="noopener noreferrer" target="_blank"
            >核验原文 ↗</a
          >
          <RouterLink
            v-else-if="src.path.startsWith('/knowledge/')"
            :to="src.path"
            target="_blank"
            rel="noopener"
            >核验原文 ↗</RouterLink
          >
          <span v-else>原件不可用</span>
          <small v-if="proof">
            · {{ proof.counted ? (proof.correct ? '引用正确' : '引用未通过') : '合并计数' }} ·
            {{ proof.landed ? '落点正确' : '落点错误' }}</small
          >
        </template>
        <p v-else class="bad">实际引用缺失{{ task.inject === c.id ? ' · 模拟移除' : '' }}</p>
      </section>
    </template>
    <template v-else>
      <p>预期关键词 · {{ c.expected || '无' }}　预期证据 · {{ c.evidence || '无' }}</p>
      <p>候选 · {{ out?.retrieved.join('、') || '无' }}</p>
      <div class="claim" v-for="(src, i) in out?.sources" :key="i">
        <p>实际引用 · {{ refKey(src) }} · {{ src.title }} · 第 {{ src.page }} 页</p>
        <blockquote>{{ src.quote }}</blockquote>
        <RouterLink
          v-if="src.path.startsWith('/knowledge/')"
          :to="src.path"
          target="_blank"
          rel="noopener"
          >核验原文 ↗</RouterLink
        >
      </div>
      <p v-if="!out?.sources.length">无引用</p>
    </template>
    <h3>执行与重试</h3>
    <p v-if="paper?.answer?.selected.length">
      原始选证 · {{ paper.answer.selected.join('、') }}　系统补齐 ·
      {{ paper.rawMissing.join('、') || '无' }}
    </p>
    <p v-if="task.source">展示原执行记录，本次{{ task.mode }}未重新请求模型。</p>
    <ExecutionTrace v-if="trace" :run="trace" />
    <p v-else>未采集执行轨迹</p>
    <p v-for="line in paper?.answer?.trace" :key="line">{{ line }}</p>
    <details v-for="(attempt, index) in item.row.attempts.slice(0, -1)" :key="attempt.id">
      <summary>第 {{ index + 1 }} 次 · {{ attempt.error || '已执行' }}</summary>
      <p>{{ attempt.output?.text }}</p>
      <ExecutionTrace v-if="attempt.output?.trace" :run="attempt.output.trace" />
      <ExecutionTrace v-else-if="attempt.failure" :run="attempt.failure" />
    </details>
  </article>
</template>
<style scoped>
.snapshot {
  overflow-wrap: anywhere;
  line-height: 1.7;
  font-size: 14px;
  min-width: 0;
}
header,
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: space-between;
}
header strong,
a,
.question {
  color: var(--accent);
}
h3 {
  font-size: 14px;
  border-top: 1px solid var(--line);
  margin: 16px 0 8px;
  padding-top: 12px;
}
p {
  margin: 6px 0;
  white-space: pre-wrap;
}
small,
blockquote {
  color: var(--secondary);
}
blockquote {
  margin: 8px 0;
  padding: 3px 12px;
  border-left: 3px solid #ccd9ef;
}
.note,
.claim,
.required {
  padding: 10px 12px;
  margin: 8px 0;
  background: var(--aside);
  border-radius: 8px;
}
.note,
.focused {
  background: #fff6e2;
  color: #714614;
}
.focused {
  outline: 2px solid #e9bc61;
}
.bad {
  color: #ac3030;
}
.full-answer {
  line-height: 1.85;
}
</style>
