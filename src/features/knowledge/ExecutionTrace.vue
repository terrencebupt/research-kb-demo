<script setup lang="ts">
import TraceWorkbench from './TraceWorkbench.vue'
import type { TraceView } from '../../domain/traceProjection'
import RetrievalTrace from './RetrievalTrace.vue'
import { modelState, type Execution } from '../../domain/paperExecution'
defineProps<{ run: Execution; explorer?: TraceView; step?: number }>()
const emit = defineEmits<{ select: [number]; evidence: [string] }>()
</script>
<template>
  <TraceWorkbench
    v-if="explorer"
    :run="run"
    :view="explorer"
    :step="step ?? 1"
    @select="emit('select', $event)"
    @evidence="emit('evidence', $event)"
  />
  <section
    v-else
    class="execution"
    :data-execution="run.id"
    :data-answer-id="run.answerId"
    aria-label="执行记录"
  >
    <div class="topline">
      <b>{{ run.origin }} · {{ run.state }}</b
      ><span>{{ modelState(run) }} · {{ run.elapsed }} ms</span>
    </div>
    <div v-if="run.answerId">
      回答 ID <code>{{ run.answerId }}</code>
    </div>
    <div>
      执行 ID <code>{{ run.id }}</code>
    </div>
    <RetrievalTrace v-if="run.retrievalVersion" :run="run" />
    <small v-else>未采集分阶段检索快照，无法据此判断原始召回。</small>
    <RetrievalTrace v-if="run.retrievalVersion" :run="run" generation />
    <details>
      <summary>执行轨迹 · {{ run.nodes.length }} 个节点</summary>
      <p>
        {{ new Date(run.started).toLocaleString('zh-CN', { hour12: false }) }} ·
        {{ run.nodes[0]?.name === '应用配置' ? '应用版本' : '资料修订' }} {{ run.revision }}
      </p>
      <p v-if="run.parent">上一轮 {{ run.parent }}</p>
      <p v-if="run.policy">{{ run.policy }} · 未使用向量检索或重排</p>
      <ol>
        <li v-for="(node, i) in run.nodes" :key="i">
          <b>{{ node.name }}</b> ·
          <span :class="{ warn: ['失败', '拦截', '降级'].includes(node.state) }">{{
            node.state
          }}</span>
          <span>
            ·
            {{
              node.ms === undefined
                ? node.state === '跳过' && node.input
                  ? '未执行'
                  : '耗时未单独采集'
                : node.ms + ' ms'
            }}</span
          >
          <div v-if="node.input">输入 · {{ node.input }}</div>
          <div>{{ node.reason ? '失败原因 · ' : '' }}{{ node.detail }}</div>
        </li>
      </ol>
      <details v-if="run.evidence?.length">
        <summary>证据定位 · {{ run.evidence.length }} 条</summary>
        <p v-for="e in run.evidence" :key="e.id">
          <b>{{ e.id }} · {{ e.metric }}</b> · v{{ e.v }} · 第 {{ e.page }} 页 · 锚点
          {{ e.start ?? '未采集' }}<br />
          <code>{{ e.fingerprint || '未采集原件指纹' }}</code>
        </p>
      </details>
      <template v-if="run.request"
        ><small v-if="run.request.purpose">{{ run.request.purpose }}</small>
        <p>
          {{ run.request.upstream === '已响应' ? '调用' : '请求' }} ID
          <code>{{ run.request.id }}</code>
        </p>
        <p>
          {{ run.request.http ? 'HTTP ' + run.request.http : '无 HTTP 响应' }} ·
          {{ run.request.ms }} ms ·
          {{ run.request.tokens === undefined ? '用量未上报' : run.request.tokens + ' tokens' }}
        </p>
      </template>
    </details>
  </section>
</template>
<style scoped>
.execution {
  background: var(--subtle, #f6f8fa);
  color: var(--secondary, #465267);
  border: 1px solid var(--line, #e3e7ed);
  border-radius: 10px;
  padding: 12px 14px;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.75;
  min-width: 0;
  margin: 8px 0;
}
.topline {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
b,
summary {
  color: var(--ink, #23364b);
  font-weight: 600;
}
summary {
  cursor: pointer;
  margin-top: 6px;
}
ol {
  margin: 10px 0;
  padding-left: 22px;
}
li {
  padding: 3px 0 5px 5px;
}
li::marker {
  color: var(--tone, #316baf);
}
.warn {
  color: #aa4716;
}
code {
  font-size: 11px;
}
.execution p {
  margin: 3px 0;
}
</style>
