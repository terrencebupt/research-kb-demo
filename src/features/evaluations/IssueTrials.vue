<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  actions47,
  blocker,
  changeLabel,
  currentBaseline,
  latestTrial,
  repairs,
  standards,
  type ReviewInput,
  type Drill,
  type Change,
  type ReviewSummary,
} from '../../domain/issueReview'
import type { Command } from '../../domain/issues'
import { replayInputs } from '../../domain/diagnosisLab'
const p = defineProps<{
  drill: Drill
  locked: boolean
  busy: boolean
  note: string
  closed: boolean
}>()
const emit = defineEmits<{ submit: [Command] }>()
const action = ref<ReviewInput['action']>('修改后复测'),
  standard = ref(currentBaseline(p.drill).standard)
const original = Object.keys(replayInputs(p.drill.sample)) as Change[]
const changes = ref<Change[]>(p.drill.gap ? ['hide'] : original)
const trial = computed(() => latestTrial(p.drill))
const prior = computed(() => currentBaseline(p.drill))
const invalid = computed(() => p.busy || !p.note.trim())
const tracked = ref('')
const selected = computed(
  () => p.drill.runs.find((x) => x.id === tracked.value) ?? p.drill.runs.at(-1),
)
const comparison = computed(() => {
  const a = p.drill.runs.find((x) => x.id === selected.value?.baseline) ?? p.drill.original
  return [
    p.drill.original,
    ...(a === p.drill.original ? [] : [a]),
    ...(selected.value ? [selected.value] : []),
  ]
})
const fields = {
  standard: '评分标准',
  governance: '治理',
  flow: '主证去向',
  answer: '实际回答',
  location: '引用落点',
  deviation: '首个偏差',
  score: '判分',
} satisfies Partial<Record<keyof ReviewSummary, string>>
function execute() {
  tracked.value = ''
  emit('submit', {
    op: '对照执行',
    input: {
      action: action.value,
      standard: standard.value,
      changes: action.value === '修改后复测' ? [...changes.value] : [],
    },
    note: p.note,
  })
}
</script>
<template>
  <div class="review stack">
    <div class="line">
      <h2>同题复测</h2>
      <span class="badge">隔离演练 · {{ drill.sample.split('/').at(-1) }}</span
      ><b>{{ closed ? '已关闭' : trial?.status || '待复测' }}</b>
    </div>
    <p>
      仅使用原任务的授权证据，演练记录独立保存，不计入正式评测。当前对照标准为
      {{ prior.standard }}。
    </p>
    <p v-if="drill.gap" class="warn">
      本单只验收新执行的记录完整性。旧题仍待复核，答案质量需另行处理。
    </p>
    <template v-if="!locked && !closed">
      <div class="line">
        <label
          >执行方式<select v-model="action" aria-label="复测方式">
            <option v-for="x in actions47" :key="x">{{ x }}</option>
          </select></label
        >
        <label
          >评分标准<select v-model="standard" aria-label="复测标准">
            <option v-for="x in standards" :value="x" :key="x">
              {{ x }} · {{ x === 'S1' ? '冻结断言' : '增加原件定位校验' }}
            </option>
          </select></label
        >
      </div>
      <p v-if="action === '原答复核' || action === '重新判分'">
        复用冻结原答，只记录人工复核或新的判分结果，不能作为修复证明。
      </p>
      <p v-else-if="action === '重新执行'">按原配置重跑，核对问题是否仍可复现。</p>
      <p v-else-if="action === '重建对照'">
        用所选标准重跑原配置，保留旧基线。重建后需要另做修改后复测。
      </p>
      <fieldset v-else>
        <legend>拟修改对象</legend>
        <div class="options">
          <label v-for="(title, key) in repairs" :key="key">
            <input type="checkbox" v-model="changes" :value="key" />{{ title }}
          </label>
        </div>
        <p v-if="changes.length > 1">多项配置同时变化，仅报告联合效果。</p>
      </fieldset>
      <p v-if="standard !== prior.standard && action !== '重建对照'" class="warn">
        标准已变化，本次不可直接比较。请切回原标准或选择「重建对照」。
      </p>
      <button
        class="action primary"
        :disabled="
          invalid ||
          (action === '修改后复测' && (!changes.length || (drill.high && !drill.contained)))
        "
        @click="execute"
      >
        执行{{ action }}
      </button>
    </template>
    <div class="line">
      <h2>执行对照</h2>
      <select v-if="selected" v-model="tracked" aria-label="查看历次记录">
        <option value="">最近一次 · 共 {{ drill.runs.length }} 次</option>
        <option v-for="(r, j) in drill.runs" :key="r.id" :value="r.id">
          {{ j + 1 }} · {{ r.action }} · {{ r.status }}
        </option>
      </select>
    </div>
    <p v-if="selected">
      {{ selected.action }} · {{ changeLabel(selected.changes) }} · {{ selected.status
      }}<br />新增失败项 ·
      {{ selected.comparable ? selected.added.join('、') || '无' : '标准不同，不计算差异' }}
    </p>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>对照项</th>
            <th v-for="x in comparison" :key="x.id">
              {{ x === drill.original ? '原执行' : x === selected ? '所选记录' : '新基线' }}
              <details>
                <summary>{{ x.id.split(' · ').at(-1)?.slice(0, 8) }}</summary>
                {{ x.id }}
              </details>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(label, key) in fields" :key="key">
            <th>{{ label }}</th>
            <td v-for="x in comparison" :key="x.id">
              <details v-if="key === 'location' && x.location.length > 42">
                <summary>
                  {{
                    x.location
                      .split(' · ')
                      .filter((v) => /预印本|正式版|第 .*页/.test(v))
                      .join(' · ') || '定位明细'
                  }}
                </summary>
                {{ x.location }}
              </details>
              <template v-else>{{ x[key] }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <template v-if="trial">
      <p v-if="trial.regression">
        同库、同模板及同规则 · {{ trial.regression.total }} 组回归 · 新增高风险
        {{ trial.regression.risks.length }} {{ trial.regression.risks.join('、') }}
      </p>
      <div v-if="!closed && !locked" class="line">
        <button
          v-if="['复测通过', '补采完成'].includes(trial.status) && !trial.regression"
          class="action"
          :disabled="invalid"
          @click="emit('submit', { op: '相关回归', note })"
        >
          执行相关回归
        </button>
        <button
          class="action primary"
          :disabled="invalid || !!blocker(drill) || !!tracked"
          @click="emit('submit', { op: '关闭', note })"
        >
          {{ drill.gap ? '仅关闭补采问题' : '验收并关闭' }}
        </button>
        <span>{{
          tracked ? '切回最近一次后可验收' : blocker(drill) || '核对验收条件后填写意见'
        }}</span>
      </div>
    </template>
  </div>
</template>
<style scoped>
.review {
  min-width: 0;
  overflow-wrap: anywhere;
}
.line,
.options {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.line label {
  display: grid;
  gap: 6px;
  max-width: 100%;
}
.options label {
  display: flex;
  gap: 5px;
  align-items: center;
}
fieldset {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 12px;
}
legend,
p,
span,
label {
  font-size: 13px;
  line-height: 1.65;
  color: var(--secondary);
}
h2,
p {
  margin: 0;
}
h2 {
  font-size: 17px;
}
.badge {
  padding: 3px 9px;
  background: #eef3ff;
  color: var(--accent);
  border-radius: 6px;
}
.warn {
  color: #92400e;
  background: #fff7ec;
  padding: 9px 12px;
}
button {
  align-self: flex-start;
}
.scroll {
  overflow: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  line-height: 1.65;
  font-size: 13px;
}
th,
td {
  border-bottom: 1px solid var(--line);
  padding: 9px;
  text-align: left;
  vertical-align: top;
}
th:first-child {
  width: 84px;
}
th {
  background: #f7f9fc;
}
summary {
  cursor: pointer;
  color: var(--accent);
}
select {
  max-width: 100%;
}
@media (max-width: 600px) {
  th:first-child {
    width: 54px;
  }
  th,
  td {
    padding: 6px 4px;
  }
}
</style>
