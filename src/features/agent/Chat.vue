<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { studyLabel } from '../../domain/paperQA'
import { recordShelf } from '../../domain/paperTurnRecord'
import ReplyProgress from './ReplyProgress.vue'
import ExecutionTrace from '../knowledge/ExecutionTrace.vue'
import { canEnter } from '../../app/navigation'
import PaperResponse from '../knowledge/PaperResponse.vue'
import { usePaperTurns } from './usePaperTurns'
import { isPages, appPath } from '../../infra/paths'
import PaperAnswer from '../knowledge/PaperAnswer.vue'
import { computed, ref, nextTick, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  Search,
  ClipboardList,
  Quote,
  GitCompare,
  PanelLeft,
  BookMarked,
  ChevronRight,
  ArrowUpRight,
  Library,
  FileText,
  Archive,
  ArrowUp,
  Plus,
  ThumbsUp,
  ThumbsDown,
  Copy,
  Bot,
  MessageCircle,
  ArrowLeft,
  BookOpen,
  Square,
  Settings2,
} from 'lucide-vue-next'
import {
  categories,
  paperCategories,
  expand,
  official,
  type Config,
  type Turn,
} from '../../domain/agents'
import type { AgentView } from '../../application/agentAnswers'
import { readAgentTurns } from '../../application/service'
import { useSession } from '../../application/session'
import SurfaceLayer from '../../ui/SurfaceLayer.vue'
import { safeText } from '../../domain/retrievalTrace'
import { send, editPath, clipboard } from './shared'
const p = defineProps<{ app: AgentView; channel: Turn['channel']; debug?: Config }>()
const s = useSession(),
  id = p.app.id
const paperApp = !p.debug && (!!p.app.preset || p.app.researchLibraries.length > 0)
const key =
  'chat.' +
  JSON.stringify([
    s.data!.context.epoch,
    s.data!.context.session,
    s.role,
    id,
    p.channel,
    paperApp ? 'app' : history.state.aisEntry,
  ])
const lastThread = paperApp
  ? p.app.turns.findLast((t) => t.user === s.role && t.channel === p.channel)?.thread
  : undefined
const route = useRoute(),
  router = useRouter()
const issueTurn = route?.query.issueTurn
const linked = p.app.turns.find(
  (t) =>
    t.user === s.role &&
    t.channel === p.channel &&
    (t.id === issueTurn || (!!route?.query.answer && t.answerId === route.query.answer)),
)
const thread = ref(
    linked?.thread ?? sessionStorage.getItem(key) ?? lastThread ?? crypto.randomUUID(),
  ),
  input = ref(''),
  box = ref<HTMLElement>(),
  fault = ref('正常'),
  busy = ref(false)
const config = computed(() => p.debug ?? p.app.display!)
const all = computed(() => p.app.turns.filter((t) => t.user === s.role && t.channel === p.channel))
const archivedKey = key + '.archived'
const archived = ref(
  new Set<string>(
    ((paperApp && sessionStorage.getItem(archivedKey)) || '').split(',').filter(Boolean),
  ),
)
function archive(k: string) {
  if (archived.value.has(k)) archived.value.delete(k)
  else {
    archived.value.add(k)
    if (k === thread.value) change()
  }
  sessionStorage.setItem(archivedKey, [...archived.value].join(','))
}
const threads = computed(() =>
  [...new Set(all.value.map((t) => t.thread).reverse())].map((k) =>
    all.value.find((t) => t.thread === k)!,
  ),
)
const search = ref('')
const composer = ref<HTMLTextAreaElement>()
const visibleThreads = computed(() => {
  const query = search.value.trim().toLowerCase()
  const matches =
    query &&
    new Set(all.value.filter((t) => t.question.toLowerCase().includes(query)).map((t) => t.thread))
  return threads.value.filter(
    (t) => (!paperApp || !archived.value.has(t.thread)) && (!matches || matches.has(t.thread)),
  )
})
const turns = computed(() => all.value.filter((t) => t.thread === thread.value))
const current = computed(() => turns.value.find((t) => t.state === '等待中'))
const icons = [Search, ClipboardList, Quote, GitCompare]
const {
  switchable,
  switchLibrary,
  preset,
  chosen,
  research,
  shelfError,
  reloadShelf,
  paperMode,
  shelf,
  works,
  legacy,
  selectedLibrary,
  canEvaluate,
  evaluate,
  remote,
  work,
  failure,
  pending,
  pendingQuestion,
  resume,
  cancel,
  chooseLibrary,
  chooseWork,
  suggested,
  followups,
  submitPaper,
} = usePaperTurns(p, thread, turns, input, busy, remember, change, key)
function stopReply() {
  cancel()
  nextTick(() => composer.value?.focus({ preventScroll: true }))
}
function prefill(question: string) {
  input.value = question
  recent.value = false
  nextTick(() => composer.value?.focus())
}
function remember() {
  sessionStorage.setItem(key, thread.value)
}
const drafts = new Map<string, string>()
watch(
  [() => s.role, () => s.data?.knowledge.accessRevision, () => p.app.version],
  () => drafts.clear(),
  { flush: 'sync' },
)
function change(k: string = crypto.randomUUID()) {
  readerTurn.value = ''
  if (pending.value) cancel()
  if (paperMode.value && input.value && turns.value.length) drafts.set(thread.value, input.value)
  else drafts.delete(thread.value)
  failure.value = ''
  selected.value = ''
  recent.value = false
  search.value = ''
  thread.value = k
  if (paperApp) {
    remote.value = false
    resume()
  }
  input.value = paperMode.value ? (drafts.get(k) ?? '') : ''
  remember()
  if (route.query.answer)
    void router.replace({ path: route.path, query: { ...route.query, answer: undefined } })
  bottom()
}
function bottom() {
  nextTick(() => {
    const el = box.value
    if (!el) return
    if (pendingQuestion.value) el.scrollTo(0, el.scrollHeight)
    else if (turns.value.at(-1)?.paper)
      el.querySelector('.ag-turn:last-child')?.scrollIntoView({ block: 'start' })
    else el.scrollTo(0, el.scrollHeight)
  })
}
const recent = ref(false)
const readerTurn = ref('')
const cacheKey = key + '.back'
onMounted(() => {
  if (linked)
    return void nextTick(() =>
      box.value
        ?.querySelector('[data-turn="' + CSS.escape(linked.id) + '"]')
        ?.scrollIntoView({ block: 'center' }),
    )
  const back = sessionStorage.getItem(cacheKey)
  if (back && !paperApp) {
    const state = JSON.parse(back)
    sessionStorage.removeItem(cacheKey)
    input.value = state.input
    box.value?.scrollTo(0, state.scroll)
  } else bottom()
})
onBeforeUnmount(() => {
  if (box.value && !paperApp)
    sessionStorage.setItem(
      cacheKey,
      JSON.stringify({ input: input.value, scroll: box.value.scrollTop }),
    )
})
watch(() => turns.value.map((t) => t.id + t.state).join(), bottom)
watch(pendingQuestion, (question) => {
  if (question) {
    readerTurn.value = ''
    bottom()
  }
})
async function submit() {
  if (!input.value.trim() || busy.value || current.value) return
  if (paperMode.value) return submitPaper(input.value.trim())
  if (chosen.value && !p.debug) return
  busy.value = true
  const submitting = thread.value,
    question = input.value
  remember()
  if (
    await send({
      id,
      op: 'send',
      turn: crypto.randomUUID(),
      thread: thread.value,
      question: input.value,
      channel: p.channel,
      debug: p.debug,
      fault: fault.value === '正常' ? '' : fault.value,
    })
  ) {
    if (thread.value === submitting && input.value === question) input.value = ''
  }
  busy.value = false
}
async function copyAnswer(t: Turn) {
  const ctx = s.data?.context
  if (!ctx || s.blocked) return
  try {
    const rows = await readAgentTurns(ctx, id, 'copy')
    const row = rows.find(
      (x) =>
        x.id === t.id &&
        x.answerId === t.answerId &&
        x.thread === thread.value &&
        x.channel === p.channel,
    )
    if (
      !box.value ||
      s.blocked ||
      ctx.role !== s.role ||
      ctx.epoch !== s.data?.context.epoch ||
      ctx.session !== s.data?.context.session
    )
      return
    if (row && row.answer === t.answer) {
      const links = row.paper?.facts.map(
        (f) => '[' + f.id + '] ' + new URL(appPath(f.source.path), location.href).href,
      )
      return clipboard([safeText(row.answer), ...(links || [])].join('\n'))
    }
  } catch {
    // 读取失败时不能退回复制旧文本。
  }
  await s.refresh(true)
  s.notify('回答或权限已变化，请重新确认', true)
}
const simulated = ref<Record<string, string>>({})
function enter(e: KeyboardEvent) {
  if (!e.shiftKey && !e.isComposing) {
    e.preventDefault()
    if (!e.repeat) void submit()
  }
}
const selected = ref(''),
  revision = ref(0),
  note = ref(''),
  reasons = ref<string[]>([]),
  failed = ref(false),
  error = ref('')
const claim = ref(''),
  evidence = ref('')
const rated = computed(() => turns.value.find((t) => t.id === selected.value)?.paper)
const parts = computed(() => rated.value?.delivery?.paragraphs ?? [])
const anchors = computed(() => parts.value.find((p) => p.id === claim.value)?.citations ?? [])
function negative(t: Turn) {
  claim.value = t.feedback?.point?.claim || ''
  evidence.value = t.feedback?.point?.evidence || ''
  selected.value = t.id
  revision.value = t.feedback?.revision ?? 0
  note.value = t.feedback?.note ?? ''
  reasons.value = [...(t.feedback?.categories ?? [])]
  error.value = ''
}
async function rate(turn: string, positive: boolean, rev: number) {
  if (!positive && failed.value) {
    failed.value = false
    error.value = '保存失败，已保留输入，请重试'
    return
  }
  if (
    await send({
      id,
      op: 'rate',
      turn,
      positive,
      revision: rev,
      note: note.value,
      categories: reasons.value,
      point:
        !positive && claim.value
          ? { claim: claim.value, evidence: evidence.value || undefined }
          : undefined,
    })
  )
    selected.value = ''
  else error.value = s.notice
}
</script>
<template>
  <div
    class="ag ag-chat"
    :class="{ debug, 'research-chat': paperMode }"
    :style="{ '--tone': config.color }"
  >
    <button
      v-if="recent && !debug"
      class="conversation-shade"
      aria-label="收起会话栏"
      @click="recent = false"
    ></button>
    <aside v-if="!debug" class="ag-side" :class="{ recent }" @keydown.esc="recent = false">
      <button class="ag-mobile" @click="recent = false">关闭会话栏</button>
      <RouterLink to="/agent" class="fields back-link"><ArrowLeft :size="16" />智能体</RouterLink>
      <button class="ag-new" :aria-label="paperMode ? '开始新对话' : undefined" @click="change()">
        <Plus :size="16" />新会话
      </button>
      <label class="history-search"
        ><Search :size="15" /><input
          v-model="search"
          type="search"
          aria-label="搜索会话"
          placeholder="搜索会话"
      /></label>
      <div class="history-list">
        <h4>最近会话</h4>
        <template v-for="t in visibleThreads" :key="t.thread">
          <div v-if="paperApp" class="paper-thread" :class="{ selected: t.thread === thread }">
            <button :title="t.question" @click="change(t.thread)">
              <MessageCircle :size="15" /><span>{{ t.question }}</span>
            </button>
            <button
              aria-label="从最近会话移除"
              title="从最近会话移除，保留正式记录"
              @click="archive(t.thread)"
            >
              <Archive :size="14" />
            </button>
          </div>
          <button v-else :class="{ selected: t.thread === thread }" @click="change(t.thread)">
            <MessageCircle :size="15" /><span>{{ t.question }}</span>
          </button>
        </template>
        <p v-if="!visibleThreads.length" class="no-history">
          {{ search.trim() ? '没有匹配的会话' : '暂无会话记录' }}
        </p>
        <details v-if="paperApp && archived.size" class="legacy">
          <summary>本标签页已移除 · {{ archived.size }}</summary>
          <button
            v-for="t in threads.filter((t) => archived.has(t.thread))"
            :key="t.thread"
            @click="archive(t.thread)"
          >
            恢复 · {{ t.question }}
          </button>
        </details>
        <details v-if="legacy.length" class="legacy">
          <summary>旧版对话 · 仅存问题</summary>
          <small>原回答未保存。点选问题可填入输入框，发送后产生新回答。</small>
          <div v-for="item in legacy" :key="item.id">
            <button v-for="(q, i) in item.questions" :key="i" @click="prefill(q)">
              {{ q }}
            </button>
          </div>
        </details>
      </div>
      <div class="ag-resources" v-if="paperMode">
        <template v-if="canEnter(s.role, '/knowledge', s.data?.rights)">
          <RouterLink class="fields ag-resource" to="/knowledge"
            ><Library :size="15" />知识库</RouterLink
          >
          <select
            v-if="switchable.length"
            aria-label="选择科研知识库"
            class="kb-picker library-switch"
            :value="research?.id || ''"
            @change="switchLibrary"
          >
            <option v-if="s.data?.evaluation.preset !== 'none'" value="">
              公开论文示范库（历史摘录）
            </option>
            <option v-for="lib in switchable" :key="lib.id" :value="lib.id">{{ lib.name }}</option>
          </select>
          <RouterLink
            v-if="s.data?.evaluation.presetEvidence"
            class="fields ag-resource"
            to="/knowledge/research"
            ><ClipboardList :size="15" />案例与错引测试</RouterLink
          >
          <RouterLink
            v-if="research"
            class="fields ag-resource"
            :to="'/knowledge/' + research.id + '/papers'"
            ><FileText :size="15" />论文版本</RouterLink
          >
        </template>
        <button
          class="fields ag-resource"
          v-if="canEvaluate"
          :disabled="busy || !shelf"
          @click="evaluate()"
        >
          <BookMarked :size="15" />评测中心
        </button>
      </div>
    </aside>
    <section class="ag-conversation">
      <header class="fields">
        <button v-if="!debug" class="ag-mobile" aria-label="最近会话" @click="recent = true">
          <PanelLeft :size="18" />
        </button>
        <strong>{{ config.title || config.name }}</strong>
        <small v-if="!debug && paperMode && preset" class="scope-name"
          ><Library :size="14" />公开论文示范库 · 只读摘录回放</small
        >
        <span v-if="debug || channel !== '站内'" class="ag-tag">{{
          debug ? '调试' : channel
        }}</span>
        <select
          v-if="!debug && app.researchLibraries.length"
          v-model="chosen"
          :disabled="busy && !pending"
          @change="chooseLibrary"
          class="kb-picker"
          aria-label="会话知识库"
        >
          <option
            v-for="lib in s.data?.knowledge.libraries.filter((l) =>
              app.researchLibraries.includes(l.id),
            )"
            :key="lib.id"
            :value="lib.id"
          >
            科研问答 · {{ lib.name }} · 库修订 {{ lib.revision }}
          </option>
          <option v-if="chosen && !research" :value="chosen" disabled>请重新选择知识库</option>
          <option value="">普通问答</option></select
        ><small v-if="!paperMode" class="scope-name">本地模拟</small>
        <RouterLink class="text-action ag-push" v-if="app.edit && !debug" :to="editPath(id)"
          ><Settings2 :size="16" />编辑应用</RouterLink
        >
        <button class="action ag-mobile-new" @click="change()">
          {{ debug ? '清空会话' : '新会话' }}
        </button>
      </header>
      <div ref="box" class="ag-messages">
        <div v-if="!turns.length && !pending" class="ag-welcome stack">
          <img v-if="config.avatar" :src="config.avatar" alt="" class="ag-glyph" /><span
            v-else
            class="ag-glyph"
            ><Bot :size="30"
          /></span>
          <h2>{{ config.welcome || config.name }}</h2>
          <p class="muted" v-if="!paperMode">{{ config.description }}</p>
          <template v-else-if="shelf">
            <p class="muted">对照论文版本，核对研究结论和原文出处。</p>
            <div class="questions" v-if="works.length">
              <div class="prompt-label">
                <b>试试这样问</b
                ><small>{{ works.length }} 项研究 · {{ shelf.editions.length }} 份材料</small>
              </div>
              <button
                v-for="(text, i) in suggested"
                :key="text"
                :disabled="busy"
                @click="submitPaper(text)"
              >
                <component :is="icons[i]" :size="18" /><span>{{ text }}</span
                ><ArrowUpRight :size="15" />
              </button>
            </div>
          </template>
          <div v-if="!paperMode && config.questions.length" class="questions">
            <div class="prompt-label"><b>常见问题</b></div>
            <button v-for="q in config.questions" :key="q" @click="prefill(q)">
              <MessageCircle :size="16" /><span>{{ q }}</span
              ><ArrowUpRight :size="15" />
            </button>
          </div>
          <div class="fields" v-if="!debug && !paperMode">
            <template v-for="(x, i) in config.links" :key="i"
              ><button v-if="x.type === '预设问题'" class="text-action" @click="input = x.target">
                {{ x.title }}</button
              ><RouterLink v-else class="text-action" :to="x.target">{{
                x.title
              }}</RouterLink></template
            >
          </div>
        </div>
        <article
          v-for="(t, i) in turns"
          :key="t.id"
          class="ag-turn stack"
          :data-thread="t.thread"
          :data-version="t.version"
          :data-turn="t.id"
          :data-answer="t.answerId"
          :data-execution="t.paper?.execution?.id ?? t.localExecution?.id"
        >
          <small v-if="i && turns[i - 1].version !== t.version"
            >应用版本已更新至 a{{ t.version }}</small
          >
          <p class="ag-question">{{ t.question }}</p>
          <div class="reply-heading">
            <img v-if="config.avatar" class="reply-icon" :src="config.avatar" alt="" />
            <span v-else class="reply-icon"><Bot :size="17" /></span>
            <b>{{ t.appName }}</b>
            <small v-if="t.paper?.delivery" class="method-label">{{
              t.paper.delivery.method === '本地规则' ? '本地核验' : t.paper.delivery.method
            }}</small>
            <small v-if="debug || t.version !== app.version">{{
              debug ? '调试' : 'a' + t.version
            }}</small>
            <small v-if="t.paper && t.paper.model !== '本地规则'" class="model-state">{{
              t.paper.model
            }}</small>
          </div>
          <template v-if="t.state === '已完成'">
            <PaperResponse
              v-if="
                t.paper &&
                shelf &&
                t.paper.library === selectedLibrary &&
                (t.paper.record || (t.paper.delivery && t.paper.revision === shelf.revision))
              "
              :question="t.question"
              :answer="t.paper"
              :shelf="t.paper.record ? recordShelf(t.paper) : shelf"
              :can-evaluate="canEvaluate"
              :active="readerTurn === t.id"
              @inspect="readerTurn = t.id"
              @evaluate="evaluate(i)"
            />
            <PaperAnswer v-else-if="t.paper" :answer="t.paper" />
            <template v-else>
              <p class="reply-body">{{ t.answer }}</p>
              <RouterLink
                v-for="source in t.sources"
                :key="source.path"
                :to="source.path"
                class="ag-cite"
                ><span
                  ><BookOpen :size="15" /> {{ source.scope }} / {{ source.title }} · v{{
                    source.v
                  }}
                  · 第 {{ source.page }} 页 · 切片 {{ source.index + 1 }}</span
                >
                <small>{{ source.quote }}</small><ChevronRight :size="15"
              /></RouterLink>
            </template>
            <details v-if="t.localExecution && app.inspect && t.sources.length">
              <summary>执行记录</summary>
              <ExecutionTrace :run="t.localExecution" />
            </details>
            <details v-if="t.debug">
              <summary>
                检索候选 {{ t.candidates.length }} → 实际上下文 {{ t.context.length }} → 回答引用
                {{ t.sources.length }}
              </summary>
              <p>
                {{ t.debug.model }} · 创造性 {{ t.debug.creativity }} · 多样性
                {{ t.debug.diversity }} · {{ t.debug.rag ? 'RAG 开启' : 'RAG 关闭' }}
              </p>
              <p>
                {{
                  expand(
                    t.debug.prompt,
                    t.question,
                    t.context.map((x) => x.quote).join(' '),
                    t.time,
                  )
                }}
              </p>
              <p v-for="x in t.candidates" :key="x.path + x.index">
                {{ x.title }} v{{ x.v }} 第 {{ x.page }} 页 · {{ x.score.toFixed(2) }} ·
                {{
                  t.context.some((y) => y.path === x.path && y.index === x.index)
                    ? '纳入上下文'
                    : '超过上下文数量'
                }}
              </p>
            </details>
            <div class="fields answer-actions">
              <button
                class="icon-btn"
                title="复制回答"
                aria-label="复制回答"
                @click="copyAnswer(t)"
              >
                <Copy />
              </button>
              <template v-if="official(t)">
                <button
                  class="icon-btn"
                  title="有帮助"
                  aria-label="点赞"
                  :aria-pressed="t.feedback?.positive === true"
                  @click="rate(t.id, true, t.feedback?.revision ?? 0)"
                >
                  <ThumbsUp />
                </button>
                <button
                  class="icon-btn"
                  title="反馈问题"
                  aria-label="点踩"
                  :aria-pressed="t.feedback?.positive === false"
                  @click="negative(t)"
                >
                  <ThumbsDown />
                </button>
                <RouterLink
                  v-if="
                    app.inspect &&
                    t.answerId &&
                    (t.paper || t.sources.length > 0) &&
                    canEnter(s.role, '/operation/history', s.data?.rights)
                  "
                  class="text-action"
                  :to="{
                    path: '/operation/history',
                    query: {
                      locate: JSON.stringify([id, t.thread, t.id, t.answerId]),
                      detail: t.answerId,
                    },
                  }"
                  >问答详情</RouterLink
                >
                <RouterLink
                  v-if="
                    t.paper &&
                    app.inspect &&
                    t.feedback &&
                    !t.feedback.positive &&
                    canEnter(s.role, '/operation/feedback', s.data?.rights)
                  "
                  class="text-action"
                  :to="{
                    path: '/operation/feedback',
                    query: { locate: t.feedback.id, detail: t.answerId },
                  }"
                  >反馈详情</RouterLink
                >
                <RouterLink
                  v-if="app.inspect && t.feedback && !t.feedback.positive"
                  class="text-action"
                  :to="{
                    path: '/operation/evaluations/issues',
                    query: { app: id, turn: t.id, ref: t.feedback.id },
                  }"
                  >跟踪问题</RouterLink
                >
                <small v-if="t.feedback">{{
                  t.feedback.positive ? '已赞' : t.feedback.status
                }}</small>
              </template>
              <template v-else>
                <button
                  v-for="label in ['赞', '踩']"
                  :key="label"
                  class="text-action"
                  @click="simulated[t.id] = label"
                >
                  模拟{{ label }}
                </button>
                <small
                  >{{
                    simulated[t.id] ? '已模拟' + simulated[t.id] + '，' : ''
                  }}不计入正式反馈</small
                >
              </template>
            </div>
          </template>
          <ReplyProgress v-else-if="t.state === '等待中'" :key="t.attempt" />
          <div v-else-if="t.state === '失败'" class="fields">
            本次回答未完成 · {{ t.fault
            }}<button
              class="text-action"
              @click="send({ id, op: 'retry', turn: t.id, attempt: t.attempt })"
            >
              原题重试</button
            ><button class="text-action" @click="input = t.question">编辑问题</button>
          </div>
          <p v-else>已停止</p>
          <template v-if="official(t) && app.inspect">
            <RouterLink
              v-for="f in t.failures"
              :key="f.attempt"
              class="text-action"
              :to="{
                path: '/operation/evaluations/issues',
                query: { app: id, turn: t.id, ref: String(f.attempt), failure: '1' },
              }"
              >跟踪第 {{ f.attempt }} 次失败</RouterLink
            >
          </template>
        </article>
        <div v-if="pendingQuestion" class="ag-pending stack">
          <p class="ag-question">{{ pendingQuestion }}</p>
          <div class="reply-heading">
            <span class="reply-icon"><Bot :size="17" /></span><b>{{ config.name }}</b>
          </div>
          <ReplyProgress :remote="!!remote" :generating="remote === 'generate'" />
        </div>
      </div>
      <footer v-if="!debug && chosen && !research" class="ag-compose">
        科研库已停用或授权发生变化，请重新选择知识库。
      </footer>
      <footer v-else class="ag-compose">
        <template v-if="paperMode">
          <nav class="follows" aria-label="推荐追问" v-if="!pending && followups.length">
            <button v-for="q in followups" :key="q" :disabled="busy" @click="submitPaper(q)">
              {{ q }}
            </button>
          </nav>
          <small v-if="remote === 'generate'"
            >将问题、证据摘录和核准表达发送给
            DeepSeek，按调用计费。正文校验失败时使用本地回答。</small
          ><small v-else-if="remote"
            >将问题与证据摘录发送给 DeepSeek，按调用计费。服务异常时使用本地核验。</small
          >
          <small role="alert" v-if="failure || shelfError"
            >{{ failure || shelfError }}
            <button v-if="shelfError" class="text-action" @click="reloadShelf">重试</button>
          </small>
          <small v-else-if="!shelf || !works.length">{{
            shelf ? '尚无可用的已发布论文。可以提问核对资料范围。' : '正在核对权限与论文…'
          }}</small>
        </template>
        <div>
          <textarea
            ref="composer"
            v-model="input"
            :aria-label="paperMode ? '科研问题' : '提问'"
            :maxlength="paperMode ? 500 : undefined"
            :disabled="paperMode && (busy || !shelf)"
            rows="2"
            :placeholder="
              paperMode
                ? pending
                  ? '正在回答…'
                  : turns.length
                    ? '继续提问，或核对其他指标…'
                    : '输入问题，或粘贴想核对的数值…'
                : turns.length
                  ? config.placeholder
                  : config.first
            "
            @keydown.enter="enter"
          />
          <div class="fields">
            <template v-if="paperMode">
              <select aria-label="研究范围" :disabled="busy" :value="work" @change="chooseWork">
                <option value="">全部研究</option>
                <option v-for="w in works" :key="w.id" :value="w.id">
                  {{
                    preset
                      ? w.id.startsWith('A.')
                        ? '四药联合治疗'
                        : '穿心莲提取物'
                      : studyLabel(w, works)
                  }}
                </option>
              </select>
              <select v-if="!isPages" aria-label="核验方式" v-model="remote" :disabled="busy">
                <option :value="false">本地核验</option>
                <option :value="true">DeepSeek 核验</option>
                <option value="generate">DeepSeek 受约束生成</option>
              </select>
              <small v-else>本地核验</small>
            </template>
            <select v-else v-model="fault" aria-label="模拟场景">
              <option>正常</option>
              <option>模型超时</option>
              <option>检索故障</option></select
            ><small class="key-help">Shift + 回车换行</small>
            <button
              v-if="pending"
              class="icon-btn ag-push"
              aria-label="停止核验"
              title="停止核验"
              @click="stopReply"
            >
              <Square />
            </button>
            <button
              v-else-if="current"
              class="icon-btn ag-push"
              aria-label="停止生成"
              @click="send({ id, op: 'stop', turn: current.id, attempt: current.attempt })"
            >
              <Square />
            </button>
            <button
              v-else
              class="icon-btn ag-push"
              title="发送"
              aria-label="发送"
              :disabled="!input.trim() || busy || s.busy || (paperMode && !shelf)"
              @click="submit"
            >
              <ArrowUp />
            </button>
          </div>
        </div>
        <small v-if="paperMode"
          >{{ preset ? '公开论文' : '已授权论文' }} · 重要结论请核对原文</small
        >
        <small v-else>{{ config.brand }} {{ config.hint }} {{ config.signature }}</small>
      </footer>
    </section>
    <SurfaceLayer v-if="selected" title="反馈原因" @close="selected = ''">
      <div class="stack">
        <label v-for="reason in rated?.delivery ? paperCategories : categories" :key="reason"
          ><input type="checkbox" :value="reason" v-model="reasons" />{{ reason }}</label
        >
        <template v-if="parts.length">
          <label
            >涉及观点<select
              class="field"
              style="width: 100%"
              v-model="claim"
              @change="evidence = ''"
            >
              <option value="">整体回答</option>
              <option v-for="p in parts" :key="p.id" :value="p.id">
                {{ p.id }} · {{ p.purpose }} · {{ p.text.slice(0, 28) }}
              </option>
            </select></label
          >
          <p v-if="claim" class="caption">{{ parts.find((p) => p.id === claim)?.text }}</p>
          <label v-if="anchors.length"
            >涉及引用<select class="field" style="width: 100%" v-model="evidence">
              <option value="">未指定</option>
              <option v-for="c in anchors" :key="c.id" :value="c.id">
                {{ c.id }} · {{ c.role }} · 第
                {{ rated?.facts.find((f) => f.id === c.id)?.source.page }} 页
              </option>
            </select></label
          >
          <small v-if="reasons.includes('错引')"
            >请选择需要核查的观点和引用。反馈仅标记疑点。</small
          >
        </template>
        <textarea class="field" placeholder="补充说明" v-model="note" /><label
          ><input type="checkbox" v-model="failed" />模拟本次保存失败</label
        >
        <p role="alert" v-if="error">{{ error }}</p>
      </div>
      <template #actions
        ><button class="action" @click="selected = ''">取消</button
        ><button class="action solid" :disabled="s.busy" @click="rate(selected, false, revision)">
          提交反馈
        </button></template
      >
    </SurfaceLayer>
  </div>
</template>

<style scoped src="./chat.css"></style>
