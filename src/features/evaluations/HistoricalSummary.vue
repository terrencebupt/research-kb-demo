<script setup lang="ts">
import { historyNotes } from '../../domain/paperHistory'
import archive from '../../../docs/research/p6-results.json'
import { bench } from '../../domain/paperBench'
</script>
<template>
  <details>
    <summary>
      历史实测 · {{ archive.date }} · 通过
      <b>{{ archive.fusion.passed }}/{{ archive.rows.length }}</b> · 只读
    </summary>
    <p>保留当时的实测摘要，未重新生成回答或轨迹。</p>
    <details>
      <summary>复盘历史 8 题</summary>
      <p v-for="item in historyNotes" :key="item.id">
        {{ item.id }} · {{ item.cause }} · {{ item.fix }} · {{ item.outcome }}
      </p>
    </details>
    <details v-for="row in archive.rows" :key="row.id">
      <summary>
        {{ row.id }}　{{ row.pass ? '通过' : '未通过' }}　{{
          bench.find((q) => q.id === row.id)?.question
        }}
      </summary>
      <p>{{ row.issues.join('、') || '未记录异常' }} · {{ row.ms }} ms</p>
    </details>
  </details>
</template>
