<script setup lang="ts">
import ReplyProgress from '../agent/ReplyProgress.vue'
import { waitForReply } from '../../domain/chatDelay'
import { isPages } from '../../infra/paths'
import { computed, ref, shallowRef, watch, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Send, BookOpen, Plus } from 'lucide-vue-next'
import { studyLabel, paperWorks, paperPrompts, type PaperAnswer } from '../../domain/paperQA'
import type { LibraryView } from '../../domain/knowledge'
import { askPaper } from '../../application/service'
import { useSession } from '../../application/session'
import { usePapers } from './usePapers'
import Answer from './PaperAnswer.vue'
const props = defineProps<{ library: LibraryView }>()
const s = useSession(),
  router = useRouter(),
  route = useRoute()
const { shelf, error } = usePapers(props)
const works = computed(() => (shelf.value ? paperWorks(shelf.value) : []))
const work = ref(String(route.query.work || ''))
const prompts = computed(() => (shelf.value ? paperPrompts(shelf.value, work.value) : []))
const remote = ref<boolean | 'generate'>(false),
  question = ref(''),
  failure = ref(''),
  body = ref<HTMLDivElement>()
const history = shallowRef<{ q: string; a: PaperAnswer }[]>([])
const pending = shallowRef<AbortController>()
const assistant = computed(() =>
  s.data?.agents.find((a) => a.researchLibraries.includes(props.library.id)),
)
const recent = computed(() => history.value.at(-1)?.a)
function clear() {
  pending.value?.abort()
  history.value = []
  question.value = ''
  failure.value = ''
}
watch(
  () =>
    [props.library.id, props.library.revision, s.role, s.data?.knowledge.accessRevision].join('/'),
  clear,
  { flush: 'sync' },
)
watch(
  shelf,
  (v) => {
    if (!v) clear()
    else if (!works.value.some((w) => w.id === work.value)) work.value = ''
  },
  { flush: 'sync' },
)
onBeforeUnmount(clear)
async function open() {
  if (assistant.value) {
    await router.push({ path: '/knowledge/assistant', query: { library: props.library.id } })
    return
  }
  const id = crypto.randomUUID()
  if (
    await s.act({ kind: 'agent', command: { op: 'paperAssistant', id, library: props.library.id } })
  )
    await router.push('/agent/' + id + '/chat')
}
async function ask() {
  const q = question.value.trim()
  if (!s.data || s.blocked || !q || pending.value || !shelf.value) return
  const started = performance.now()
  const ctrl = new AbortController()
  pending.value = ctrl
  failure.value = ''
  try {
    const previous =
      recent.value?.library === props.library.id &&
      recent.value?.revision === props.library.revision
        ? recent.value.scope
        : undefined
    const a = await askPaper(
      s.data.context,
      {
        library: props.library.id,
        work: work.value,
        question: q,
        previous,
        remote: !!remote.value,
        generate: remote.value === 'generate',
      },
      ctrl.signal,
      remote.value ? undefined : () => waitForReply(started, ctrl.signal),
    )
    if (ctrl.signal.aborted) return
    history.value = [...history.value, { q, a }]
    await nextTick()
    body.value?.lastElementChild?.scrollIntoView({ block: 'start' })
    question.value = ''
  } catch (e) {
    if (!ctrl.signal.aborted) failure.value = (e as Error).message
  } finally {
    if (pending.value === ctrl) pending.value = undefined
  }
}
</script>
<template>
  <div class="paper-chat">
    <div class="controls">
      <strong>{{ library.name }} · 库修订 {{ shelf?.revision ?? library.revision }}</strong>
      <RouterLink class="text-action" :to="'/knowledge/' + library.id + '/papers'"
        ><BookOpen :size="15" /> 论文版本</RouterLink
      >
      <RouterLink
        class="action"
        v-if="s.data?.evaluation.sources.some((t) => !t.app && t.library === library.id)"
        :to="{
          path: '/operation/evaluations',
          query: { library: library.id, from: 'debug', mode: 'debug' },
        }"
        >评测中心</RouterLink
      ><button class="action" @click="clear"><Plus :size="14" />新会话</button>
      <RouterLink
        class="action"
        :to="{ path: '/knowledge/assistant', query: { library: library.id } }"
        >对话工作区</RouterLink
      >
      <button
        v-if="assistant || ['a', 'b', 'editor'].includes(s.role)"
        class="action"
        @click="open"
      >
        {{ assistant ? '打开科研助手' : '创建私有科研助手' }}
      </button>
    </div>
    <div ref="body" class="stream">
      <div v-if="!history.length" class="intro">
        <BookOpen :size="30" />
        <h2>核验论文结论</h2>
        <p>仅核验本库已发布且有权访问的论文，按稿别列出证据和使用范围。</p>
        <small>调试对话仅在当前页面保留。使用科研助手可保存会话和反馈。</small>
      </div>
      <div v-for="(r, i) in history" :key="i" class="exchange">
        <div class="question">{{ r.q }}</div>
        <Answer :answer="r.a" :shelf="shelf" />
      </div>
    </div>
    <form @submit.prevent="ask">
      <div class="choices">
        <select aria-label="研究范围" v-model="work" :disabled="!!pending">
          <option value="">自动识别 · {{ works.length }} 项研究</option>
          <option v-for="w in works" :key="w.id" :value="w.id">{{ studyLabel(w, works) }}</option>
        </select>
        <select aria-label="回答模式" v-model="remote" :disabled="!!pending">
          <option :value="false">本地核验</option>
          <option v-if="!isPages" :value="true">DeepSeek 证据审核</option>
          <option v-if="!isPages" value="generate">DeepSeek 受约束生成</option>
        </select>
      </div>
      <small v-if="remote === 'generate'"
        >问题、证据摘录和核准表达将发送给 DeepSeek，按调用计费。校验失败时使用本地回答。</small
      ><small v-else-if="remote"
        >发送问题、候选结论及对应原文摘录至模型服务。请确认材料可外发。</small
      >
      <div v-if="prompts.length" class="suggestions" :class="{ compact: recent }">
        <button
          v-for="q in prompts"
          :key="q"
          type="button"
          :disabled="!!pending"
          @click="question = q"
        >
          {{ q }}
        </button>
      </div>
      <ReplyProgress v-if="pending" :remote="!!remote" :generating="remote === 'generate'" />
      <div v-if="error || failure" role="alert">{{ error || failure }}</div>
      <small v-else-if="shelf && !works.length"
        >尚无可用的已发布论文。<RouterLink :to="'/knowledge/' + library.id"
          >查看本库资料</RouterLink
        ></small
      >
      <div class="input">
        <textarea
          aria-label="科研问题"
          v-model="question"
          :disabled="!!pending"
          maxlength="500"
          rows="2"
          placeholder="输入论文问题，可指定预印本、正式版或统计指标"
          @keydown.enter.exact="
            (e) => {
              if (!e.isComposing) {
                e.preventDefault()
                ask()
              }
            }
          "
        />
        <button v-if="pending" type="button" class="action" @click="pending.abort()">停止</button>
        <button v-else type="submit" class="action primary" :disabled="!question.trim() || !shelf">
          <Send :size="14" />发送
        </button>
      </div>
    </form>
  </div>
</template>
<style scoped>
.paper-chat {
  display: flex;
  flex-direction: column;
  height: calc(100% - 48px);
  min-height: 0;
  background: #fafafb;
  --ink: var(--kb-accent, #5146cb);
}
.controls,
.input,
.choices,
.suggestions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.controls {
  padding: 12px 20px;
  background: white;
  border-bottom: 1px solid var(--line);
}
.controls a {
  margin-right: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink);
}
.stream {
  flex: 1;
  overflow: auto;
  padding: 16px;
}
.exchange,
.intro,
form {
  width: min(820px, 100%);
  margin: 0 auto;
}
.exchange {
  padding: 16px 0 28px;
}
.intro {
  text-align: center;
  padding: clamp(20px, 14vh, 170px) 0 20px;
  color: var(--secondary);
}
.intro svg {
  color: var(--ink);
}
.intro h2 {
  margin: 14px 0;
  color: #222638;
  font-size: 22px;
}
.intro p {
  margin: 8px 0;
}
.question {
  margin: 0 0 20px auto;
  background: #eeedff;
  padding: 10px 15px;
  border-radius: 15px 15px 2px 15px;
  width: fit-content;
  overflow-wrap: anywhere;
}
form {
  padding: 10px 16px 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  overflow: auto;
  max-height: 55%;
  flex-shrink: 0;
}
select {
  padding: 6px 10px;
  min-width: 0;
  border-radius: 8px;
  border: 1px solid var(--line, #e3e5ed);
  background: white;
  font-size: 13px;
  max-width: 100%;
  text-overflow: ellipsis;
}
select:first-child {
  width: 0;
  flex: 1;
}
.suggestions.compact {
  flex-wrap: nowrap;
  overflow: auto;
  padding-bottom: 2px;
  scrollbar-width: thin;
}
.suggestions.compact button {
  white-space: nowrap;
}
.suggestions button {
  font-size: 12px;
  color: var(--ink);
  padding: 5px 10px;
  border-radius: 14px;
  background: #efeffd;
  text-align: left;
}
.input {
  background: white;
  border: 1px solid #d9dbe7;
  border-radius: 14px;
  padding: 12px;
  box-shadow: 0 3px 12px #20203508;
}
.input:focus-within {
  border-color: var(--ink);
}
textarea {
  flex: 1;
  border: none;
  min-width: 80px;
  resize: none;
  padding: 4px;
  outline: none;
  font: inherit;
  line-height: 1.5;
}
small {
  font-size: 12px;
  color: var(--secondary);
}
[role='alert'] {
  color: #b34027;
}
</style>
