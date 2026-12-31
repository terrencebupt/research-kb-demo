<script setup lang="ts">
import { center } from '../../app/evaluationRoutes'
import { submitAnswerDraft } from '../../application/answerDrafts'
import { useRouter } from 'vue-router'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { computed, ref, onUnmounted } from 'vue'
import type { Row } from '../../application/operations'
import { useSession } from '../../application/session'
import { displayTime, locationKey, vote } from '../../domain/operations'
import { roles, type Role } from '../../domain/model'
import { reasons, type Resolution } from '../../domain/feedback'
import SurfaceLayer from '../../ui/SurfaceLayer.vue'
const p = defineProps<{ row: Row; sample: string; feedback: boolean }>()
const emit = defineEmits<{ close: [] }>()
const s = useSession(),
  f = computed(() => p.row.feedback)
const router = useRouter()
const canReview = computed(() => {
  const a = p.row.research
  return (
    !p.sample &&
    p.row.formal &&
    a?.recorded &&
    a.executionId &&
    s.data?.evaluation.sources.some((v) => v.library === a.library && !v.app) &&
    s.data.evaluation.sources.some((v) => v.library === a.library && v.app === p.row.app)
  )
})
const point = computed(() => f.value?.point)
const flagged = computed(() => p.row.research?.paragraphs?.find((x) => x.id === point.value?.claim))
const atSource = computed(() =>
  p.row.sources.find((x) => x.claim && x.claim === point.value?.evidence),
)
const choices = computed(() => (f.value && !f.value.positive ? f.value.categories : ['原答复核']))
const reviewReason = ref(choices.value[0])
const sending = ref(false),
  draftMessage = ref('')
async function queue() {
  const r = p.row
  if (
    !canReview.value ||
    !r.research?.executionId ||
    sending.value ||
    !s.data ||
    s.blocked ||
    stale.value
  )
    return
  sending.value = true
  draftMessage.value = ''
  try {
    const result = await submitAnswerDraft(s.data.context, {
      app: r.app,
      turn: r.turn,
      answer: r.answerId,
      execution: r.research.executionId,
      reason: reviewReason.value,
      feedback: f.value && !f.value.positive ? f.value.id : undefined,
      revision: f.value?.revision,
    })
    if (disposed || s.blocked) return
    if (result.published) {
      draftMessage.value = '该轮次已审核入集，无需重复送评'
      return
    }
    s.notify(result.created ? '已存入待审核草稿' : '该原因已送评，已打开原草稿')
    await router.push({
      path: center,
      query: { app: r.app, library: r.research.library },
      state: { answerDraft: result.id },
    })
  } catch (e) {
    draftMessage.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
const governance = computed(() =>
  s.data?.paperIssues.find(
    (v) => v.library === p.row.research?.library && v.issueId === p.row.research?.decision?.issueId,
  ),
)
const revision = ref(f.value?.revision),
  action = ref<Resolution['action']>(),
  note = ref(''),
  reason = ref(''),
  target = ref<Role>(),
  fail = ref(false),
  error = ref('')
const stale = computed(() => revision.value !== f.value?.revision)
function clear() {
  reviewReason.value = choices.value[0]
  revision.value = f.value?.revision
  note.value = reason.value = error.value = ''
  action.value = target.value = undefined
  fail.value = false
}
let disposed = false
onUnmounted(() => (disposed = true))
async function commit() {
  const r = p.row,
    feedback = f.value
  if (!feedback || stale.value || !action.value || s.busy) return
  if (fail.value) {
    fail.value = false
    error.value = '保存失败，已保留输入，请重试'
    return
  }
  const ok = await s.act({
    kind: 'operation',
    command: {
      sample: p.sample,
      app: r.app,
      turn: r.turn,
      answer: r.answerId,
      feedback: feedback.id,
      revision: revision.value!,
      action: action.value,
      note: note.value,
      reason: reason.value,
      target: target.value,
    },
  })
  if (disposed) return
  if (ok) {
    clear()
    emit('close')
  } else error.value = s.notice
}
const linked = computed(() => {
  const locate = p.feedback ? locationKey(p.row) : f.value?.id
  return {
    path: p.feedback ? '/operation/history' : '/operation/feedback',
    query: { sample: p.sample, locate, detail: p.row.answerId },
  }
})
</script>
<template>
  <SurfaceLayer
    mode="drawer"
    :width="590"
    :title="feedback ? '反馈详情' : '问答详情'"
    @close="emit('close')"
  >
    <div class="gov stack op-detail">
      <div class="fields">
        <span class="pill">{{ row.appName }} · a{{ row.version }}</span
        >{{ row.channel }} ·
        {{ row.sourceKind === '演示记录' ? '演示记录' : row.formal ? '正式' : '调试记录'
        }}<span class="caption push">{{ displayTime(row.time) }}</span>
      </div>
      <p class="caption">会话 {{ row.thread }} · 第 {{ row.round }} 轮 · {{ row.name }}</p>
      <div v-if="row.research" class="stack sep">
        <div class="fields">
          <b>{{ row.research.mode }}</b><span v-if="row.research.replay">历史摘录</span> · 资料 r{{
            row.research.revision
          }}
          · {{ row.research.range || '当前问题' }}
          <span v-if="row.research.inherited">承接上轮</span>
        </div>
        <p v-if="row.research.mode === '本地降级'" class="hint">
          实时选证未完成，本次按本地证据回答。
        </p>
        <RouterLink
          v-if="row.research.previous"
          class="text-action"
          :to="{
            path: '/operation/history',
            query: {
              detail: row.research.previous.answerId,
              locate: locationKey({ ...row, ...row.research.previous }),
            },
          }"
          >上轮 · {{ row.research.previous.question }} ↗</RouterLink
        >
        <p v-else-if="row.research.parent" class="caption">上轮记录已不可用</p>
        <div v-if="row.research.decision" class="fields">
          <span
            >回答时治理 · {{ row.research.decision.category }} ·
            {{ row.research.decision.status }}</span
          >
          <RouterLink v-if="governance" class="text-action" :to="governance.path"
            >当前治理 · {{ governance.status }} ↗</RouterLink
          >
        </div>
      </div>
      <h2>{{ row.question }}</h2>
      <section v-if="flagged" class="flagged">
        <b>反馈涉及 · {{ flagged.id }} {{ flagged.purpose }}</b>
        <p>{{ flagged.text }}</p>
        <div v-if="atSource">
          {{ atSource.claim }} · {{ atSource.label }} · 文件 v{{ atSource.v }} · 第
          {{ atSource.page }} 页 · 行起点 {{ atSource.anchorStart }}
          <RouterLink v-if="atSource.path?.startsWith('/')" class="text-action" :to="atSource.path"
            >核对原文 ↗</RouterLink
          >
        </div>
        <small v-else-if="point?.evidence">原文当前不可用</small>
        <small>用户标记的疑点，仍需核实。</small>
      </section>
      <div v-if="canReview" class="fields review-actions">
        <select
          v-if="choices.length > 1"
          class="field"
          aria-label="送评原因"
          v-model="reviewReason"
        >
          <option v-for="c in choices" :key="c">{{ c }}</option>
        </select>
        <button type="button" class="action solid" :disabled="sending || stale" @click="queue">
          {{ row.research?.pending.includes(reviewReason) ? '查看待审核草稿' : '加入待审核草稿' }}
        </button>
        <RouterLink
          class="text-action"
          :to="{
            path: center,
            query: {
              tab: 'answers',
              app: row.app,
              answer: row.answerId,
              library: row.research?.library,
            },
          }"
          >关联原答</RouterLink
        >
        <p v-if="draftMessage" role="status">{{ draftMessage }}</p>
      </div>
      <p v-if="row.research" class="caption">当时交付的回答 · 第 {{ row.round }} 轮</p>
      <p class="hint quote">{{ row.answer }}</p>
      <ExecutionTrace v-if="row.execution" :run="row.execution" />
      <p class="caption">回答 {{ row.answerId }} · {{ row.topic || '未归类' }}</p>
      <div class="stack sep">
        <div class="fields">
          <b>回答依据</b><span class="muted">{{ row.retrieval }}</span>
          <RouterLink
            v-if="row.debug"
            class="text-action push"
            :to="{
              path: '/legacy-agent/edit',
              query: { mjAppid: row.app, appType: '对话', section: '对话调试' },
            }"
            >检查应用配置</RouterLink
          >
        </div>
        <template v-for="x in row.sources" :key="x.claim || x.path + x.index">
          <span class="caption" v-if="x.claim"
            >{{ x.claim }} · {{ x.label }}
            <template v-if="x.anchorStart !== undefined"
              >· 行起点 {{ x.anchorStart }}</template
            ></span
          >
          <a
            v-if="x.path?.startsWith('https://')"
            :href="x.path"
            class="text-action"
            target="_blank"
            rel="noopener noreferrer"
            >{{ x.title }} · 第 {{ x.page }} 页 ↗</a
          >
          <RouterLink v-else-if="x.path" class="text-action" :to="x.path"
            >{{ x.scope }} / {{ x.title }} v{{ x.v }} · 第 {{ x.page }} 页 ·
            {{ x.claim ? '原文锚点 ' + x.claim : '切片 ' + (x.index + 1) }}</RouterLink
          >
          <details v-else>
            <summary>{{ x.scope }} / {{ x.title }} v{{ x.v }} · 切片 {{ x.index + 1 }}</summary>
            <p class="hint">只读样例 · {{ x.quote }}</p>
          </details>
        </template>
      </div>
      <div class="fields sep">
        <RouterLink
          v-if="!sample && row.formal && f && !f.positive"
          class="text-action"
          :to="{
            path: '/operation/evaluations/issues',
            query: { app: row.app, turn: row.turn, ref: f.id },
          }"
          >跟踪问题</RouterLink
        >
        <b>{{ vote(row) }}</b><span v-if="f" class="pill">{{ f.status }}</span>
        <RouterLink v-if="f" class="text-action push" :to="linked">{{
          feedback ? '查看原问答' : '查看反馈'
        }}</RouterLink>
      </div>
      <template v-if="f">
        <p>反馈 {{ f.id }} · {{ f.categories.join('、') || '点赞' }} {{ f.note }}</p>
        <p class="caption">
          首次评价 {{ displayTime(f.at) }} · 最近变更 {{ displayTime(f.updated) }}
        </p>
        <div v-if="feedback" class="stack">
          <b>处理轨迹 · {{ f.handler ? roles[f.handler] : '暂无处理人' }}</b>
          <p v-for="(line, i) in f.log" :key="i" class="caption">{{ line }}</p>
          <p v-if="!f.log.length" class="caption">暂无处理记录</p>
          <p class="hint" v-if="stale">
            反馈已更新，旧操作已失效。<button class="text-action" @click="clear">重载详情</button>
          </p>
          <div v-else-if="!f.positive" class="stack sep">
            <div v-if="!action" class="fields">
              <template v-if="f.status === '待处理'">
                <button class="action solid" @click="action = '领取'">领取</button>
                <button class="action" @click="action = '直接处理'">直接处理</button>
              </template>
              <button
                class="action solid"
                v-if="f.status === '处理中' && s.role === f.handler"
                @click="action = '完成处理'"
              >
                完成处理
              </button>
              <button
                class="action"
                v-if="row.manage && f.status !== '已处理'"
                :disabled="!row.targets.length"
                @click="action = '改派'"
              >
                改派
              </button>
              <button
                class="action"
                v-if="row.manage && f.status === '已处理'"
                @click="action = '重开'"
              >
                重开
              </button>
            </div>
            <template v-else>
              <b>{{ action }} · {{ f.id }}</b>
              <select class="field" v-if="action === '改派'" aria-label="新处理人" v-model="target">
                <option :value="undefined">请选择新处理人</option>
                <option v-for="v in row.targets" :value="v" :key="v">{{ roles[v] }}</option>
              </select>
              <template v-if="!['领取', '改派'].includes(action)">
                <select
                  class="field"
                  v-if="action !== '重开'"
                  v-model="reason"
                  aria-label="原因类别"
                >
                  <option value="">请选择原因类别</option>
                  <option v-for="v in reasons" :key="v">{{ v }}</option>
                </select>
                <textarea
                  rows="3"
                  class="field"
                  v-model="note"
                  :placeholder="
                    action === '重开' ? '重开理由' : '处理说明，可记录修订版本与复核结果'
                  "
                />
              </template>
              <label><input type="checkbox" v-model="fail" /> 模拟本次保存失败</label>
              <p class="problem" role="alert" v-if="error">{{ error }}</p>
              <div class="actions">
                <button class="action" :disabled="s.busy" @click="clear">取消</button>
                <button class="action solid" :disabled="s.busy" @click="commit">
                  确认{{ action }}
                </button>
              </div>
            </template>
          </div>
        </div>
      </template>
      <template v-if="!feedback || row.execution">
        <details v-if="row.message" class="sep">
          <summary>
            消息 {{ row.message }} · {{ sample ? '查看 3 次调用样例' : '查看本次模型调用' }}
          </summary>
          <p v-if="sample" class="hint">
            C1 · Embedding · 80 tokens<br />C2 · Rerank · 20 tokens<br />C3 · LLM · 300 tokens
          </p>
          <RouterLink
            class="text-action"
            :to="{
              path: '/operation/model-monitor',
              query: { message: row.message, group: sample ? undefined : '本地记录' },
            }"
            >核对模型调用明细</RouterLink
          >
        </details>
        <p v-else-if="!row.execution" class="caption">未记录可查看的模型调用</p>
      </template>
    </div>
  </SurfaceLayer>
</template>
<style scoped>
.flagged {
  padding: 13px 16px;
  border-radius: 8px;
  background: #fff8eb;
  border-left: 3px solid #d69634;
  color: #64431d;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.flagged p {
  margin: 5px 0;
  color: #332e29;
}
.flagged small {
  display: block;
  color: #826131;
}
.review-actions {
  flex-wrap: wrap;
  gap: 12px;
}
</style>
