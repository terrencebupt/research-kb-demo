<script setup lang="ts">
import { appPath, isPages } from '../../infra/paths'
import { ref, computed, shallowRef, onBeforeUnmount, nextTick, onMounted } from 'vue'
import {
  ClipboardCheck,
  BookOpenText,
  ArrowUp,
  ArrowUpRight,
  ArrowRight,
  MessagesSquare,
  Library,
  PanelLeft,
  Plus,
  MessageSquare,
  Trash2,
  Check,
  FileText,
  GitCompare,
  Quote,
  ClipboardList,
  Sparkles,
  X,
  Search,
  ChevronRight,
  Copy,
} from 'lucide-vue-next'
import {
  paperWorks,
  paperPrompts,
  textOf,
  type Shelf,
  type Claim,
  type PaperAnswer,
} from '../../domain/paperQA'
import AnswerReview from './AnswerReview.vue'
import OriginalEvidence from './OriginalEvidence.vue'
import { versionName } from '../../domain/paperReview'
import { askPreset, presetName } from '../../application/researchPreset'
import {
  newThread,
  previousScope,
  persistThreads,
  loadThreads,
  type Thread,
} from '../../application/researchThreads'
import { useSession } from '../../application/session'
import { answerPreset } from '../../application/presetConsult'
import { askPaper, authorizePublicQuestion } from '../../application/service'
import type { LibraryView } from '../../domain/knowledge'
import type { Sample } from '../../domain/paperAudit'
const emit = defineEmits<{ evaluate: [sample?: Sample] }>()
const props = defineProps<{ shelf: Shelf; library?: LibraryView }>()
const session = useSession()
const works = paperWorks(props.shelf)
const editions = props.shelf.editions
const scopeName = (id: string) =>
  props.library
    ? works.find((w) => w.id === id)?.title
    : id.startsWith('A.')
      ? '四药联合治疗'
      : '穿心莲提取物'
const storeKey = [
  'ais.paper.dialog.v1',
  session.data?.context.epoch,
  session.role,
  session.data?.context.session,
  props.shelf.revision,
].join(':')
const failed = ref(''),
  storageWarning = ref('')
const sessions = ref<Thread[]>([])
const current = ref<Thread>(newThread())
if (!props.library) {
  try {
    const stored = loadThreads(sessionStorage, storeKey, props.shelf)
    sessions.value = stored.items
    current.value = stored.active
  } catch {
    storageWarning.value = '历史会话无法读取，本次仍可提问。'
  }
}
const work = computed(() => current.value.work)
const turns = computed(() => current.value.turns)
const q = ref(''),
  input = ref<HTMLTextAreaElement>(),
  stream = ref<HTMLElement>()
const remote = ref(false)
const nav = ref(false),
  hidden = ref(false)
const pending = shallowRef<AbortController>()
const source = shallowRef<Claim>()
const reader = ref<HTMLElement>()
const citations = computed(
  () => turns.value.find((t) => source.value && t.a.facts.includes(source.value))?.a.facts || [],
)
const paper = computed(() => editions.find((e) => e.id === source.value?.source.item))
const row = computed(() => paper.value?.anchors[source.value?.source.index ?? -1])
const removing = ref(''),
  copied = ref(-1)
const suggested = computed(() => {
  if (props.library) return paperPrompts(props.shelf, work.value).slice(0, 4)
  const list = [
    '穿心莲提取物能显著降低肺炎发生率吗？',
    '四药联合治疗能显著降低 28 天死亡率吗？',
    'P 值 0.039 出自哪个版本？',
    '预印本和正式版的死亡人数变了吗？',
  ]
  return list.filter((_, i) => !work.value || work.value.startsWith(i % 2 ? 'A.' : 'B.'))
})
const icons = [Search, ClipboardList, Quote, GitCompare]
const followups = computed(() => {
  const last = turns.value.at(-1)
  if (!last) return []
  const endpoint = last.a.scope?.endpoint
  if (!last.a.facts.length) return suggested.value.slice(0, 2)
  if (props.library)
    return paperPrompts(props.shelf, last.a.scope?.work)
      .filter((q) => q !== last.q)
      .slice(0, 2)
  if (endpoint === 'Pneumonia')
    return ['为什么两个版本的 P 值不一样？', '只看最早的预印本', '那 CRP 呢？'].filter(
      (t) => last.q !== t,
    )
  if (endpoint?.includes('mortality'))
    return ['只看正式版', '那预印本呢？', '那死亡人数呢？'].filter((t) => last.q !== t)
  return ['穿心莲的肺炎发生率有何变化？', '那正式版呢？']
})
function save() {
  if (props.library) return
  try {
    persistThreads(sessionStorage, storeKey, sessions.value, current.value.id)
  } catch {
    storageWarning.value = '浏览器未能保存会话，刷新后可能丢失。'
  }
}
function focusLast() {
  nextTick(() => {
    if (stream.value) stream.value.scrollTop = stream.value.scrollHeight
  })
}
onMounted(focusLast)
onBeforeUnmount(() => pending.value?.abort())
function select(t: Thread) {
  pending.value?.abort()
  pending.value = undefined
  current.value = t
  q.value = failed.value = removing.value = ''
  source.value = undefined
  copied.value = -1
  nav.value = false
  save()
  focusLast()
}
function remove(id: string) {
  sessions.value = sessions.value.filter((t) => t.id !== id)
  if (current.value.id === id) select(newThread())
  removing.value = ''
  save()
}
async function ask(value: string) {
  const question = value.trim()
  if (!question || pending.value || question.length > 500 || !session.data || session.blocked)
    return
  if (turns.value.length >= 50) {
    failed.value = '本次对话已达 50 轮，请新建对话。'
    return
  }
  const ctrl = new AbortController()
  pending.value = ctrl
  failed.value = ''
  source.value = undefined
  const args = { question, work: work.value, previous: previousScope(turns.value) }
  try {
    const a = props.library
      ? await askPaper(
          session.data.context,
          { ...args, library: props.library.id, remote: false },
          ctrl.signal,
        )
      : remote.value && !isPages
        ? await answerPreset(props.shelf, args, ctrl.signal, (x, plan) =>
            authorizePublicQuestion(session.data!.context, x, plan),
          )
        : askPreset(props.shelf, args)
    if (ctrl.signal.aborted) return
    const t = current.value
    t.turns.push({ q: question, a })
    sessions.value = [t, ...sessions.value.filter((x) => x.id !== t.id)].slice(0, 20)
    q.value = ''
    save()
    await nextTick()
    const last = stream.value?.querySelector('article:last-of-type')
    last?.scrollIntoView({ block: 'start' })
  } catch (e) {
    if (!ctrl.signal.aborted) failed.value = (e as Error).message
  } finally {
    if (pending.value === ctrl) {
      pending.value = undefined
      nextTick(() => input.value?.focus({ preventScroll: true }))
    }
  }
}
function enter(e: KeyboardEvent) {
  if (!e.isComposing) {
    e.preventDefault()
    ask(q.value)
  }
}
async function copy(a: PaperAnswer, i: number) {
  try {
    await navigator.clipboard.writeText(
      textOf(a) +
        '\n' +
        a.facts
          .map((f) => '[' + f.id + '] ' + new URL(appPath(f.source.path), location.href).href)
          .join('\n'),
    )
    copied.value = i
  } catch {
    failed.value = '浏览器未允许复制，请选中回答手动复制。'
  }
}
const room = ref<HTMLElement>()
function toggle() {
  if ((room.value?.clientWidth ?? 0) <= 860) {
    source.value = undefined
    nav.value = !nav.value
  } else {
    hidden.value = !hidden.value
    nav.value = false
  }
}
function label(c: Claim) {
  const e = editions.find((e) => e.id === c.source.item)
  return e ? versionName(e) : c.label.split(' · ')[0]
}
function retracted(c: Claim) {
  const e = editions.find((e) => e.id === c.source.item)
  return e?.fields.kind === '预印本' && !!e.results?.withdrawal
}
function parts(a: PaperAnswer) {
  return a.summary
    .split(/(\[E\d+\])/)
    .map((text) => a.facts.find((f) => '[' + f.id + ']' === text) ?? text)
}
function inspect(c: Claim) {
  source.value = c
  nextTick(() => reader.value?.scrollTo(0, 0))
  nav.value = false
}
function close() {
  source.value = undefined
  nav.value = false
  removing.value = ''
}
</script>
<template>
  <div ref="room" class="room" @keydown.esc="close">
    <button v-if="nav || source" class="shade" aria-label="收起面板" @click="close"></button>
    <aside class="history" :class="{ open: nav, hidden }">
      <div class="top">
        <strong>会话</strong
        ><button class="icon-btn" aria-label="收起侧栏" @click="toggle">
          <PanelLeft :size="17" />
        </button>
      </div>
      <button class="action primary create" @click="select(newThread())">
        <Plus :size="16" />新建对话
      </button>
      <div class="heading">研究范围</div>
      <div class="studies">
        <button :aria-pressed="!work" @click="select(newThread())">
          <Library :size="16" />全部研究<span>{{ works.length }}</span>
        </button>
        <button
          v-for="w in works"
          :key="w.id"
          :aria-pressed="work === w.id"
          :title="w.title"
          @click="select(newThread(w.id))"
        >
          <FileText :size="16" /><span class="cut">{{ scopeName(w.id) }}</span
          ><span>{{ w.editions.length }} 份</span>
        </button>
      </div>
      <div class="heading">最近对话</div>
      <div class="recent">
        <p v-if="!sessions.length">提问后，对话会显示在这里</p>
        <div
          v-for="t in sessions"
          :key="t.id"
          class="session"
          :class="{ active: current.id === t.id }"
        >
          <template v-if="removing === t.id"
            ><span>删除对话？</span><button @click="remove(t.id)" class="danger">删除</button
            ><button @click="removing = ''">取消</button></template
          >
          <template v-else>
            <button class="recall" :title="t.turns[0].q" @click="select(t)">
              <MessageSquare :size="15" /><span class="cut">{{ t.turns[0].q }}</span>
            </button>
            <button aria-label="删除此对话" class="erase" @click="removing = t.id">
              <Trash2 :size="14" />
            </button>
          </template>
        </div>
      </div>
      <footer>
        <span v-if="storageWarning">{{ storageWarning }}</span>
        <span v-else>{{
          library ? '当前页面内保留，离开后清空' : '本标签页保留最近 20 个对话'
        }}</span>
        <RouterLink v-if="library" :to="'/knowledge/' + library.id + '/debug?mode=papers'"
          >库内调试与模型核验<ArrowUpRight :size="14"
        /></RouterLink>
        <RouterLink v-else to="/knowledge"
          ><Library :size="16" />管理知识库<ArrowUpRight :size="14"
        /></RouterLink>
      </footer>
    </aside>
    <div class="dialogue">
      <div class="bar">
        <button
          class="icon-btn menu"
          :class="{ show: hidden }"
          aria-label="会话列表"
          @click="toggle"
        >
          <PanelLeft :size="17" />
        </button>
        <span class="cut">{{ work ? scopeName(work) : library?.name || presetName }}</span>
        <span v-if="library || isPages" class="mode">本地核验</span>
        <select v-else class="mode" v-model="remote" aria-label="核验方式" :disabled="!!pending">
          <option :value="false">本地核验</option>
          <option :value="true">DeepSeek 核验</option>
        </select>
        <button
          class="icon-btn push"
          aria-label="开始新对话"
          title="新建对话"
          @click="select(newThread())"
        >
          <Plus :size="18" />
        </button>
      </div>
      <div class="stream" ref="stream">
        <div v-if="!turns.length" class="welcome">
          <div class="symbol"><BookOpenText :size="28" /><Sparkles :size="17" /></div>
          <h2>想核验哪项研究结论？</h2>
          <p v-if="works.length">
            <template v-if="isPages && !library"
              >在线体验使用浏览器本地核验。发布版与预印本均可查阅。<br
            /></template>
            已接入 {{ works.length }} 项研究、{{ editions.length }}
            份材料。你可以比较不同版本，或追溯一个数字的出处。
          </p>
          <p v-else>还没有可核验的已发布论文。请先上传并发布论文。</p>
          <div class="questions">
            <button v-for="(text, i) in suggested" :key="text" @click="ask(text)">
              <component :is="icons[i]" :size="18" /><span>{{ text }}</span
              ><ArrowUpRight :size="15" />
            </button>
          </div>
          <RouterLink v-if="library" :to="'/knowledge/' + library.id + '/papers'"
            >查看论文版本 <ArrowRight :size="14"
          /></RouterLink>
        </div>
        <div v-else class="turns" aria-live="polite">
          <article v-for="(t, i) in turns" :key="current.id + i">
            <p class="bubble">{{ t.q }}</p>
            <div class="author">
              <BookOpenText :size="17" />科研助手
              <small
                v-if="
                  t.a.selected.length || t.a.model.includes('降级') || t.a.model.includes('未调用')
                "
                >{{ t.a.model }} {{ t.a.tokens ? ' · ' + t.a.tokens + ' tokens' : '' }}</small
              >
            </div>
            <p class="summary">
              <template v-for="(part, j) in parts(t.a)" :key="j">
                <button v-if="typeof part !== 'string'" class="cite" @click="inspect(part)">
                  {{ part.id }}
                </button>
                <template v-else>{{ part }}</template>
              </template>
            </p>
            <AnswerReview :shelf="shelf" :answer="t.a" inline @inspect="inspect" />
            <button
              v-for="f in t.a.facts"
              :key="f.id"
              class="fact"
              :class="{ chosen: source === f }"
              @click="inspect(f)"
            >
              <span
                ><b>{{ f.id }} · {{ label(f) }}</b
                >第 {{ f.source.page }} 页
                <span class="flag" v-if="retracted(f)">· 已撤回</span></span
              ><span>{{ f.text }}</span
              ><ChevronRight :size="16" />
            </button>
            <div class="tools">
              <button
                class="evaluate"
                @click="
                  emit('evaluate', {
                    question: t.q,
                    work: work,
                    previous: previousScope(turns.slice(0, i)),
                    answer: t.a,
                  })
                "
              >
                <ClipboardCheck :size="14" />评测回答
              </button>
              <button @click="copy(t.a, i)">
                <Check v-if="copied === i" :size="14" /><Copy v-else :size="14" />{{
                  copied === i ? '已复制' : '复制回答'
                }}
              </button>
              <details>
                <summary>核验过程</summary>
                <p v-for="line in t.a.trace" :key="line">{{ line }}</p>
              </details>
            </div>
          </article>
        </div>
      </div>
      <div class="bottom">
        <div v-if="turns.length" class="follows">
          <MessagesSquare :size="15" /><button
            v-for="text in followups"
            :key="text"
            @click="ask(text)"
          >
            {{ text }}
          </button>
        </div>
        <small v-if="remote"
          >将问题与公开证据摘录发给
          DeepSeek，按调用计费。服务异常时改用本地核验，刷新仅恢复本地结果。</small
        >
        <div v-if="failed" role="alert">{{ failed }}</div>
        <form @submit.prevent="ask(q)">
          <textarea
            aria-label="科研问题"
            rows="2"
            ref="input"
            maxlength="500"
            v-model="q"
            :disabled="!!pending || !works.length"
            placeholder="输入论文问题，或粘贴想核对的数值…"
            @keydown.enter.exact="enter"
          ></textarea>
          <div class="formBar">
            <span>Enter 发送 · Shift + Enter 换行</span
            ><small v-if="q.length">{{ q.length }} / 500</small>
            <button
              class="send"
              type="submit"
              aria-label="发送"
              :disabled="!q.trim() || !!pending || !works.length"
            >
              <ArrowUp :size="18" />
            </button>
          </div>
        </form>
        <div class="hint">
          {{ library ? '基于当前有权访问的已发布论文' : '基于公开文献摘录，无需模型密钥' }} ·
          重要结论请核对原文
        </div>
      </div>
    </div>
    <aside v-if="source && paper" ref="reader" class="reader" aria-label="出处核验">
      <div class="top">
        <strong>出处核验 · {{ source.id }}</strong
        ><button aria-label="关闭出处" class="icon-btn" @click="close"><X :size="17" /></button>
      </div>
      <div v-if="citations.length > 1" class="targets">
        <button v-for="f in citations" :key="f.id" :aria-pressed="source === f" @click="inspect(f)">
          {{ f.id }} · {{ label(f) }} {{ f.metric === '撤回' ? '' : f.metric }}
        </button>
      </div>
      <b class="tag">{{ label(source) }} · 第 {{ source.source.page }} 页</b>
      <span class="locator">{{ row?.locator || row?.section || '原文摘录' }}</span>
      <p v-if="retracted(source)" class="withdrawn">
        此稿已撤回，数据仅供追溯。请核对正式版和作者声明。
      </p>
      <blockquote>{{ source.source.quote }}</blockquote>
      <OriginalEvidence
        :key="[source.source.item, source.source.index, source.id, source.metric].join('/')"
        :claim="source"
        :edition="paper"
        :library="library?.id"
        :revision="shelf.revision"
      />
      <h3>{{ paper.fields.title || paper.name }}</h3>
      <p>{{ paper.fields.venue }} · {{ paper.date || paper.fields.year }}</p>
      <p v-if="paper.fields.doi">DOI {{ paper.fields.doi }}</p>
      <p class="claim">{{ source.text }}</p>
    </aside>
  </div>
</template>
<style scoped src="./research-room.css"></style>
