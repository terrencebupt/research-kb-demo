<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useSession } from '../../application/session'
import { openPreset } from '../../application/researchPreset'
import { presetId, presetAgentId } from '../../domain/paperSources'
import { bench } from '../../domain/paperBench'
import { center, checkedQuery, invalidLocation, destination } from '../../app/evaluationRoutes'
import EvaluationDesk from '../knowledge/EvaluationDesk.vue'
import PaperEvaluation from '../knowledge/PaperEvaluation.vue'
import '../knowledge/library.css'

const router = useRouter(),
  show = ref(false)
const s = useSession(),
  route = useRoute()
const review = computed(() => {
  try {
    const q = checkedQuery(route.query)
    const data = s.data
    if (
      !data ||
      !q.library ||
      q.panel !== 'research' ||
      q.taskId ||
      q.edition ||
      q.result ||
      q.faultType ||
      q.progress ||
      q.other ||
      q.id ||
      q.run ||
      q.row ||
      q.turn ||
      q.ref ||
      q.failure ||
      q.metric ||
      q.tab ||
      q.anchor ||
      q.change ||
      q.part ||
      (q.from === 'chat' && !q.app) ||
      (q.answer && (!q.app || q.from !== 'chat' || q.case || q.group || q.search)) ||
      (q.group && !['全部', '未通过', '历史 8 题', '版本不符', '模型漏选'].includes(q.group)) ||
      (q.case && !bench.some((c) => c.id === q.case))
    )
      throw Error(invalidLocation)
    const demo = q.library === presetId
    const library = data.knowledge.libraries.find(
      (l) => l.id === q.library && l.research && l.level >= 5 && l.state === '使用中',
    )
    if (demo && (q.app !== presetAgentId || q.mode || q.preview || q.sdk))
      throw Error(invalidLocation)
    if (
      (demo ? data.evaluation.preset !== 'manage' : !library) ||
      !data.evaluation.sources.some((t) => t.library === q.library && t.app === (q.app || ''))
    )
      throw Error('无权查看该应用的评测，或原资料已不可用。')
    const preset = demo ? openPreset() : undefined
    const app = data.agents.find((a) => a.id === q.app)
    if ((q.sdk || q.preview) && (!app?.sdk || (q.preview && !app.edit)))
      throw Error(invalidLocation)
    if (!q.answer) return { library, preset }
    const rows =
      app?.turns.filter(
        (t) => t.user === s.role && t.channel === (q.sdk ? 'SDK' : q.preview ? '预览' : '站内'),
      ) || []
    const turn = rows.find((t) => t.answerId === q.answer)
    if (
      !turn?.paper ||
      turn.paper.library !== q.library ||
      turn.paper.revision !== (preset || library)?.revision
    )
      throw Error('原回答不可访问，请核对权限和版本。')
    const prior = rows.slice(0, rows.indexOf(turn)).findLast((t) => t.thread === turn.thread)?.paper
    const previous =
      prior?.facts.length && prior.library === q.library && prior.revision === turn.paper.revision
        ? prior.scope
        : undefined
    return {
      library,
      preset,
      sample: {
        question: turn.question,
        work: turn.paperWork,
        answer: turn.paper,
        remote:
          !!turn.paper.selected.length || turn.paper.execution?.request?.upstream === '已响应',
        previous,
      },
    }
  } catch (e) {
    return { error: (e as Error).message }
  }
})
</script>
<template>
  <div v-if="review.error" class="stack" style="padding: var(--gutter)">
    <h1>评测中心</h1>
    <p role="alert">{{ review.error }}</p>
    <RouterLink :to="center" class="text-action">返回评测中心</RouterLink>
  </div>
  <template v-else>
    <PaperEvaluation :sample="review.sample" />
    <div v-if="review.preset" class="kb sampleAudit">
      <button v-if="!review.sample" class="text-action" @click="show = !show">Bad Case 跟踪</button>
      <template v-if="review.sample || show">
        <p>历史摘录引用核验 · 模拟副本不进入任务成绩。</p>
        <EvaluationDesk
          :key="[s.role, s.data?.context.session, s.data?.knowledge.accessRevision].join('/')"
          :shelf="review.preset"
          :initial="review.sample"
          @chat="router.push(destination(route.query))"
        />
      </template>
    </div>
  </template>
</template>

<style scoped>
.sampleAudit {
  padding: 0 var(--gutter);
  container: assistant / inline-size;
  min-width: 0;
}
</style>
