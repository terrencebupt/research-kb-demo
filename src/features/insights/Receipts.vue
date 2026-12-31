<script setup lang="ts">
import { computed } from 'vue'
import type { Entry, Usage } from '../../domain/consumption'
import { reconcile, type Activity } from '../../domain/receipts'
const props = defineProps<{
  rows: Entry[]
  activity: Activity[]
  duplicates: Usage['duplicates']
  amount: boolean
  from: string
  to: string
}>()
defineEmits<{ open: [data: { label: string; rows: Entry[] }] }>()
const ledger = computed(() =>
  reconcile(props.rows, props.activity, props.duplicates, props.from, props.to),
)
</script>
<template>
  <section class="box stack" aria-label="调用对账">
    <h2>调用对账</h2>
    <p v-if="!rows.length" class="caption">当前时段无已确认调用，成本不可比较。</p>
    <template v-else>
      <div>
        回执与执行一致 {{ ledger.matched.length }} / {{ rows.length }} · 已去重
        {{ ledger.repeated.length }} 条 · 待核查 {{ ledger.issues.length }} 项
      </div>
      <div class="grid-scroll">
        <table>
          <thead>
            <tr>
              <th>模型与职责</th>
              <th>确认响应</th>
              <th>失败</th>
              <th>已报 Token</th>
              <th>用量覆盖</th>
              <th>平均耗时</th>
              <th v-if="amount">已报费用（元）</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in ledger.groups" :key="g.label">
              <td>
                <button
                  class="text-action"
                  @click="$emit('open', { label: g.label, rows: g.items })"
                >
                  {{ g.label }}
                </button>
              </td>
              <td>{{ g.stats.calls }}</td>
              <td>{{ g.stats.failed }}</td>
              <td>{{ g.stats.known ? g.stats.tokens : '—' }}</td>
              <td>{{ g.stats.known }} / {{ g.stats.calls }}</td>
              <td>{{ g.stats.samples ? g.stats.ms + ' ms' : '—' }}（{{ g.stats.samples }} 次）</td>
              <td v-if="amount">
                {{ g.stats.amount }}（{{ g.stats.moneyCount }} / {{ g.stats.calls }}）
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="caption">
        按请求编号去重，包含失败响应。缺报不记零。仅核对可见执行与回执，缺少同题同证据的多模型实测及完整账单，成本不可比较。
      </p>
    </template>
    <p class="caption">
      排除本地、回放、模拟及明确未调用的执行 {{ ledger.excluded }} 次 · 请求信息不足
      {{ ledger.unknown }} 次
    </p>
    <details v-if="ledger.issues.length || ledger.repeated.length">
      <summary>核对差异及重复编号</summary>
      <p v-for="(x, i) in ledger.issues" :key="i">{{ x }}</p>
      <p v-for="(x, i) in ledger.repeated" :key="'r' + i">{{ x.id }} · 重复记录</p>
    </details>
  </section>
</template>
<style scoped>
section {
  min-width: 0;
  overflow-wrap: anywhere;
}
.grid-scroll {
  overflow-x: auto;
}
table {
  width: 100%;
  white-space: nowrap;
}
th,
td {
  text-align: left;
  padding: 9px 12px;
}
</style>
