<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '../../application/session'
import type { Book } from '../../application/evaluations'
import { center } from '../../app/evaluationRoutes'
import { recordShelf } from '../../domain/paperTurnRecord'
import { auditClaim } from '../../domain/paperAudit'
import { statistic } from '../../domain/paperReview'
import { submitAnswerDraft } from '../../application/answerDrafts'
import PaperResponse from '../knowledge/PaperResponse.vue'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'

const props = defineProps<{ book: Book }>()
const s = useSession(),
  router = useRouter(),
  q = useRoute().query
const active = ref('')
const message = ref('')
const sending = ref(false)
const reason = ref('')
const reasons = computed(() => {
  const f = current.value?.t.feedback
  return f && !f.positive ? f.categories : ['原答复核']
})
async function enqueue() {
  const r = current.value
  if (!r || !r.a.execution?.id || sending.value) return
  sending.value = true
  try {
    const f = r.t.feedback
    const res = await submitAnswerDraft(s.data!.context, {
      app: r.app,
      turn: r.t.id,
      answer: r.id,
      execution: r.a.execution.id,
      feedback: f && !f.positive ? f.id : undefined,
      revision: f?.revision,
      reason: reasons.value.includes(reason.value) ? reason.value : reasons.value[0],
    })
    if (res.published) {
      message.value = '该轮次已审核入集'
      return
    }
    await router.push({
      path: center,
      query: { app: r.app, library: r.a.library },
      state: { answerDraft: res.id },
    })
  } catch (e) {
    message.value = (e as Error).message
  } finally {
    sending.value = false
  }
}
const libs = computed(
  () =>
    s.data?.knowledge.libraries.filter(
      (l) =>
        l.research &&
        l.level >= 5 &&
        l.state === '使用中' &&
        s.data?.evaluation.sources.some((t) => t.app && t.library === l.id),
    ) ?? [],
)
const rows = computed(() =>
  (s.data?.agents ?? [])
    .flatMap((app) => {
      if (!s.data?.evaluation.sources.some((v) => v.library === q.library && v.app === app.id))
        return []
      return app.turns.flatMap((t) => {
        const a = t.paper,
          standard = a?.record?.standard
        if (
          !a ||
          !t.answerId ||
          a.library !== q.library ||
          t.state !== '已完成' ||
          !props.book.targets.some(
            (v) => v.app === app.id && v.version === t.version && v.library === a.library,
          ) ||
          (q.case && q.case !== standard?.id) ||
          (q.from === 'chat' &&
            (t.user !== s.role || t.channel !== (q.preview ? '预览' : q.sdk ? 'SDK' : '站内'))) ||
          (q.from !== 'chat' && t.channel === '预览')
        )
          return []
        const shelf = recordShelf(a)
        const issue = s.data?.paperIssues?.find(
          (i) => i.issueId === a.decision?.issueId && i.library === a.library,
        )
        const previous = app.turns.find(
          (x) =>
            x.id === a.execution?.parent && x.thread === t.thread && x.paper?.library === a.library,
        )
        const locations = a.facts.map((f) => {
          const e = shelf.editions.find((e) => e.id === f.source.item)
          return {
            f,
            check: a.record
              ? auditClaim(shelf, a, f)
              : {
                  actual: f.label.split(' · ')[0] + ' · 第 ' + f.source.page + ' 页',
                  error: '未采集原文核对记录',
                },
            row: e?.anchors[f.source.index],
            proof: standard?.proofs?.find((p) => p.id === f.id),
          }
        })
        return [{ id: t.answerId, app: app.id, t, a, standard, shelf, issue, previous, locations }]
      })
    })
    .sort((a, b) => b.t.time - a.t.time),
)
type Row = (typeof rows.value)[number]
const current = computed(() =>
  q.answer ? rows.value.find((r) => r.id === q.answer && r.app === q.app) : rows.value[0],
)
function comparable(a: Row, b: Row) {
  return (
    !!a.standard &&
    a.id !== b.id &&
    a.app === b.app &&
    a.standard.dataset === b.standard?.dataset &&
    a.standard.id === b.standard.id &&
    a.standard.policy === b.standard.policy &&
    a.t.channel === b.t.channel
  )
}
const other = computed(
  () => current.value && rows.value.find((r) => r.id === q.other && comparable(current.value!, r)),
)
const entries = computed(() =>
  current.value && (!q.other || other.value)
    ? [current.value, ...(other.value ? [other.value] : [])].sort((a, b) => a.t.time - b.t.time)
    : [],
)
function filter(library: string, code = '') {
  void router.push({ path: center, query: { tab: 'answers', library, case: code || undefined } })
}
function select(row: Row, compare = false) {
  const first = compare ? current.value! : row
  void router.push({
    path: center,
    query: { ...q, app: first.app, answer: first.id, other: compare ? row.id : undefined },
  })
}
const changed = (e: Event) => (e.target as HTMLSelectElement).value
const date = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false })
</script>
<template>
  <section class="linked">
    <div class="filters">
      <label
        >知识库<select
          class="field"
          :value="q.library"
          @change="filter(changed($event), String(q.case || ''))"
        >
          <option v-for="l in libs" :key="l.id" :value="l.id">{{ l.name }}</option>
        </select></label
      >
      <label
        >题号<select
          aria-label="题号"
          class="field"
          :value="q.case || ''"
          @change="filter(String(q.library), changed($event))"
        >
          <option value="">全部原答</option>
          <option value="B01">B01 · 肺炎发生率</option>
        </select></label
      >
      <span>{{ rows.length }} 条原答</span>
      <button
        v-if="q.app"
        class="text-action"
        @click="filter(String(q.library), String(q.case || ''))"
      >
        查看本库全部应用
      </button>
    </div>
    <p role="alert" v-if="!entries.length && (q.answer || q.other)">
      原回答不可访问，或两条原答的题集版本、应用或渠道不一致。请重新选择。
    </p>
    <p v-else-if="!rows.length" role="status">
      此范围暂无可查看的关联原答。完成提问后可在这里核对当时的回答、证据和执行记录。
    </p>
    <div class="results" v-if="rows.length">
      <aside aria-label="原答列表">
        <div
          class="choice"
          v-for="r in rows"
          :key="r.id"
          :class="{ picked: entries.some((v) => v.id === r.id) }"
        >
          <button class="pick" :aria-pressed="r.id === current?.id" @click="select(r)">
            <small
              >{{ r.a.record ? r.standard?.id || '自由提问' : '旧版原答' }} ·
              {{ r.a.record ? r.a.decision?.status || '未作跨版判断' : '未采集治理快照' }}</small
            >
            <strong>{{ r.t.question }}</strong><small
              >{{ date(r.t.time) }} · 修订 {{ r.a.revision }}</small
            >
          </button>
          <button
            v-if="current && comparable(current, r)"
            class="text-action"
            @click="r.id === other?.id ? select(current) : select(r, true)"
          >
            {{ r.id === other?.id ? '取消对比' : '与当前原答对比' }}
          </button>
        </div>
      </aside>
      <div class="detail" v-if="entries.length && current">
        <section class="standard" v-if="current.standard">
          <strong
            >{{ current.standard.id }}　{{ current.standard.name }} v{{
              current.standard.version
            }}</strong
          >
          <span>核验规则 {{ current.standard.policy }} · 仅核对原答</span>
          <p>
            {{ current.standard.question }}　{{ current.standard.expect }}。避免{{
              current.standard.forbid
            }}。
          </p>
          <details>
            <summary>查看标准证据</summary>
            <p v-for="target in current.standard.targets" :key="target.key">{{ target.label }}</p>
          </details>
        </section>
        <section class="standard" v-else-if="current.a.record">
          <p>本轮未关联已审核标准，仅核对引用，不评整题。</p>
        </section>
        <div
          class="filters"
          v-if="current.a.record && current.a.execution && current.t.channel !== '预览'"
        >
          <span
            >已记录 {{ current.locations.length }} 条引用 · 待核对
            {{ current.locations.filter((v) => v.check.error).length }} 条</span
          >
          <select aria-label="送评原因" class="field" v-if="reasons.length > 1" v-model="reason">
            <option value="">默认 · {{ reasons[0] }}</option>
            <option v-for="v in reasons" :key="v">{{ v }}</option>
          </select>
          <button class="action" :disabled="sending" @click="enqueue">加入待审核草稿</button
          ><span v-if="message" role="status">{{ message }}</span>
        </div>
        <div class="pair" :class="{ split: entries.length === 2 }">
          <article class="audit" v-for="r in entries" :key="r.id">
            <header>
              <small
                >{{ r.t.appName }} v{{ r.t.version }} · {{ r.t.channel }} · {{ r.a.model }}</small
              >
              <h2>{{ r.t.question }}</h2>
              <small>{{ date(r.t.time) }}　库修订 {{ r.a.revision }}</small>
              <div class="decision" v-if="r.a.decision">
                <strong>回答时 · {{ r.a.decision.status }}</strong>
                <RouterLink v-if="r.issue" class="text-action" :to="r.issue.path"
                  >当前治理 · {{ r.issue.status }} ↗</RouterLink
                >
              </div>
              <details>
                <summary>会话与上文</summary>
                <p>会话 {{ r.t.thread }}</p>
                <p>轮次 {{ r.t.id }}</p>
                <p>
                  {{
                    !r.a.execution
                      ? '未采集上文'
                      : r.a.execution.parent
                        ? r.previous?.question || '上一轮不可访问'
                        : '新会话'
                  }}
                </p>
              </details>
            </header>
            <div v-if="!r.a.record">
              <small>旧版原答 · 按当时文本展示，未补录标准或重跑</small>
              <p style="white-space: pre-wrap">{{ r.t.answer }}</p>
            </div>
            <PaperResponse
              v-else
              :answer="r.a"
              :shelf="r.shelf"
              :active="active === r.id"
              :can-evaluate="false"
              audit
              @inspect="active = r.id"
            />
            <p v-if="r.t.feedback">
              用户反馈 · {{ r.t.feedback.positive ? '有帮助' : '未解决' }} {{ r.t.feedback.note }}
            </p>
            <section class="proof">
              <strong>实际落点</strong>
              <small v-if="r.standard"
                >标准证据覆盖 {{ r.standard.targets?.filter((t) => t.hit).length }} /
                {{ r.standard.targets?.length }}</small
              >
              <p v-if="r.standard && r.a.decision?.status === '证据不足'">
                根据回答时的治理决定收窄结论。覆盖数按原标准列示，不代表本轮得分。
              </p>
              <p v-if="!r.locations.length">本轮没有引用。</p>
              <div v-for="x in r.locations" :key="x.f.id">
                <b>{{ x.f.id }} · {{ x.check.actual }} · 文件 v{{ x.f.source.v }}</b>
                <span>{{
                  x.check.error ||
                  (x.proof ? (x.proof.correct ? '符合标准' : '待核对标准') : '引用记录一致')
                }}</span>
                <p>
                  {{ x.f.source.title }} · {{ x.row?.locator || x.row?.section || '正文' }} · 行起点
                  {{ x.f.source.anchorStart }} · {{ statistic(x.f) }}
                </p>
                <details>
                  <summary>原文与引用地址</summary>
                  <p>{{ x.f.source.quote }}</p>
                  <code>{{ x.f.source.path }}</code>
                </details>
              </div>
              <p v-for="n in r.standard?.targets?.filter((t) => !t.hit)" :key="n.key">
                未覆盖 · {{ n.label }}
              </p>
            </section>
            <ExecutionTrace v-if="r.a.execution" :run="r.a.execution" />
            <p v-else>本轮未采集执行记录。</p>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.linked {
  container-type: inline-size;
  --kb-accent: var(--accent);
  --soft: #f6f8fc;
  --border: 1px solid var(--line);
  font-size: 14px;
  line-height: 1.65;
}
.filters,
.filters label,
.decision {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.filters {
  gap: 16px;
  margin-bottom: 18px;
  color: var(--secondary);
}
.field {
  max-width: min(300px, 70cqw);
}
.results {
  display: grid;
  grid-template-columns: 226px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
aside {
  max-height: 70vh;
  overflow: auto;
  display: grid;
  gap: 8px;
}
.choice {
  padding: 12px;
  border: var(--border);
  border-radius: 9px;
}
.picked {
  border-color: #a3b9f1;
  background: #f4f7ff;
}
.pick {
  display: grid;
  gap: 5px;
  text-align: left;
  width: 100%;
  overflow-wrap: anywhere;
}
.choice .text-action {
  font-size: 12px;
  margin-top: 7px;
}
.detail,
header,
.pair,
.proof {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.standard,
.audit {
  padding: 18px;
  border: var(--border);
  border-radius: 12px;
  background: white;
  min-width: 0;
  overflow-wrap: anywhere;
}
.standard {
  background: var(--soft);
  font-size: 13px;
}
.standard span,
.proof span,
.proof small {
  font-size: 12px;
  margin-left: 10px;
  color: var(--secondary);
}
.audit {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
header {
  gap: 5px;
  border-bottom: var(--border);
  padding-bottom: 10px;
}
summary {
  cursor: pointer;
  color: var(--kb-accent);
  font-size: 13px;
}
.decision {
  color: var(--accent);
  font-size: 13px;
  justify-content: space-between;
}
.proof {
  display: block;
  font-size: 13px;
}
.proof > div {
  margin: 8px 0;
  padding-top: 8px;
  border-top: var(--border);
}
.audit :deep(.reader) {
  position: fixed;
  top: 0;
  height: 100dvh;
  z-index: 21;
  width: min(540px, 100vw);
  box-shadow: -8px 0 30px #121d351f;
}
.audit :deep(.shade) {
  position: fixed;
  z-index: 20;
  display: block;
}
.audit :deep(.summary) {
  color: var(--text, #1d2940);
}
@container (min-width:940px) {
  .split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width:730px) {
  .results {
    grid-template-columns: minmax(0, 1fr);
  }
  aside {
    display: flex;
    max-width: 100%;
    overflow-x: auto;
    padding-bottom: 5px;
  }
  .choice {
    flex: 0 0 min(225px, 80%);
  }
  .filters {
    gap: 8px;
  }
  .audit,
  .standard {
    padding: 12px;
  }
}
</style>
