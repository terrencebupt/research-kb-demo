<script setup lang="ts">
import { ref } from 'vue'
import { injections, anchorLabel, anchorUrl } from '../../domain/paperBench'
const shown = ref('')
</script>
<template>
  <div class="faults">
    <p>
      固定证据 · {{ injections.filter((i) => i.detected).length }} /
      {{ injections.length }} 检出。模拟副本不计入任务成绩。
    </p>
    <table>
      <thead>
        <tr>
          <th>注入编号</th>
          <th>原题</th>
          <th>预期错误</th>
          <th>检出结果</th>
          <th>核对</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="r in injections" :key="r.id">
          <tr>
            <td>{{ r.id }}</td>
            <td>{{ r.base }}</td>
            <td>{{ r.expected }}</td>
            <td>{{ r.actual.join('、') || '未检出' }}</td>
            <td>
              <button
                class="text-action"
                :aria-expanded="shown === r.id"
                @click="shown = shown === r.id ? '' : r.id"
              >
                {{ shown === r.id ? '收起' : '对比副本' }}
              </button>
            </td>
          </tr>
          <tr v-if="shown === r.id">
            <td colspan="5">
              <b>{{ r.question }}</b>
              <div class="pair">
                <section v-for="(o, i) in [r.original, r.copy]" :key="i">
                  <b>{{ i ? '错误副本 · 模拟注入' : '正确副本' }}</b>
                  <p>{{ o.message }}</p>
                  <article v-for="(f, j) in o.claims" :key="j">
                    <p>{{ f.text }}</p>
                    <p>标注 · {{ f.id || '已移除' }}　落点 · {{ f.dest || '已移除' }}</p>
                    <a
                      v-if="f.dest && anchorUrl(f.dest)"
                      :href="anchorUrl(f.dest)"
                      class="text-action"
                      target="_blank"
                      rel="noopener noreferrer"
                      >核验实际落点 ↗</a
                    >
                    <p>{{ anchorLabel(f.dest || '') }}</p>
                  </article>
                  <p v-if="!o.claims.length">观点已移除</p>
                </section>
              </div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.faults {
  overflow: auto;
  line-height: 1.7;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  min-width: 540px;
}
th,
td {
  padding: 10px;
  border-bottom: 1px solid var(--line);
}
.pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 12px;
}
section {
  background: #edf8f4;
  padding: 14px;
  border-radius: 10px;
}
section + section {
  background: #fff4e8;
}
article {
  margin-top: 12px;
}
</style>
