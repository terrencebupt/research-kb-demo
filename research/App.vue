<script setup>
import { ref, computed, nextTick, onMounted } from 'vue'
import {
  MessagesSquare,
  Columns2,
  ClipboardCheck,
  BookOpen,
  PanelLeft,
  ChevronRight,
  ChevronDown,
  ArrowUp,
  ArrowUpRight,
  Plus,
  MessageSquare,
  Copy,
  Check,
  FileText,
  Info,
  TriangleAlert,
  X,
  Menu,
  FileSearch,
} from 'lucide-vue-next'
import { facts, papers, comparison, evidence, sourceFor, link } from './data.mjs'
import { ask, status } from './client.mjs'
import { answer } from './engine.mjs'
import Evaluation from './Evaluation.vue'
import Reader from './Reader.vue'
import brand from '../public/mark.svg?raw'
const online = ref(false),
  config = ref({ enabled: false }),
  busy = ref(''),
  evaluating = ref(false)
let cancel
async function refreshConfig() {
  config.value = await status()
  if (!config.value.enabled) online.value = false
}
function stop() {
  if (cancel) cancel.abort()
  busy.value = ''
  cancel = null
}
function switchMode() {
  if (!config.value.enabled && !online.value) {
    about.value = true
    return
  }
  stop()
  online.value = !online.value
}
const pages = [
  { name: '论文问答', icon: MessagesSquare },
  { name: '版本对比', icon: Columns2 },
  { name: '评测中心', icon: ClipboardCheck },
]
const page = ref(0),
  work = ref('A'),
  side = ref(true),
  mobile = ref(false),
  drawer = ref(''),
  about = ref(false),
  filter = ref(false),
  msg = ref(''),
  box = ref(),
  stream = ref(),
  scroller = ref()
const paper = computed(() => papers[work.value])
const question = (k) => papers[k].questions[0]
const starter = (k) => ({ key: k, turns: [answer(question(k), k)] })
const history = ref([starter('A'), starter('B')]),
  selected = ref(0)
const turns = computed(() => history.value[selected.value]?.turns || [])
const suggestions = computed(() =>
  paper.value.questions.filter((q) => q !== turns.value.at(-1)?.question).slice(0, 3),
)
const out = computed(() => comparison[work.value].filter((row) => !filter.value || row[5]))
let restore = null
function read(id) {
  if (!drawer.value) restore = document.activeElement
  drawer.value = id
  mobile.value = false
}
function closeReader() {
  drawer.value = ''
  nextTick(() => restore?.focus?.({ preventScroll: true }))
}
function go(n) {
  if (n !== 0) stop()
  page.value = n
  mobile.value = false
  drawer.value = ''
  filter.value = false
  about.value = false
  if (n === 0) scrollToTurn()
  if (scroller.value) scroller.value.scrollTop = 0
}
function scrollToTurn() {
  nextTick(() => {
    const t = stream.value?.lastElementChild
    if (t) stream.value.scrollTop = t.offsetTop - 24
  })
}
function openChat(i) {
  stop()
  selected.value = i
  work.value = history.value[i].key
  msg.value = ''
  go(0)
}
function choose(k, keep = false) {
  stop()
  work.value = k
  filter.value = false
  if (!keep) msg.value = ''
  selected.value = history.value.findIndex((c) => c.key === k)
  if (page.value === 2) go(0)
  mobile.value = false
  scrollToTurn()
}
function start() {
  stop()
  selected.value = -1
  msg.value = ''
  go(0)
  nextTick(() => box.value?.focus())
}
async function submit(value = msg.value, replay = false) {
  value = value.trim()
  if (!value || busy.value) return
  const last = turns.value.at(replay ? -2 : -1)
  let result
  if (online.value) {
    const request = new AbortController()
    cancel = request
    busy.value = value
    try {
      result = await ask(
        {
          question: value,
          work: work.value,
          previous: last?.mode === 'model' ? last.question : '',
          priorMetric: last?.mode === 'model' ? last.contextMetric : '',
        },
        request.signal,
      )
    } catch (error) {
      if (request.signal.aborted) return
      result = {
        ...answer(value, work.value, last?.question, [], last?.contextMetric),
        fallback: error.message,
      }
    } finally {
      if (cancel === request) {
        busy.value = ''
        cancel = null
      }
    }
    if (request.signal.aborted) return
  } else result = answer(value, work.value, last?.question, [], last?.contextMetric)
  if (!result.work) result.work = work.value
  if (selected.value < 0 || work.value !== result.work) {
    work.value = result.work
    history.value.unshift({ key: work.value, turns: [] })
    selected.value = 0
  }
  history.value[selected.value].turns.push(result)
  msg.value = ''
  go(0)
  nextTick(resize)
}
function resize() {
  if (box.value) {
    box.value.style.height = 'auto'
    box.value.style.height = Math.min(112, box.value.scrollHeight) + 'px'
  }
}
const ids = (t) => [...new Set(t.claims.map((c) => c.id))]
const preview = (t) =>
  [t.work + '1', t.work + '2'].every((id) => ids(t).includes(id)) &&
  ['method', 'significance'].includes(t.difference) &&
  ['current', 'compare'].includes(t.action)
const compact = (t) =>
  comparison[t.work].filter((r, i) =>
    t.work === 'A' ? [0, 3, 4, 5].includes(i) : [0, 2, 3].includes(i),
  )
function parts(str) {
  return str.split(
    /(显著降低|未达到统计学显著性|0\.039|0\.112|−0\.07|0\.53|−0\.08|0\.023|已撤回的预印本)/g,
  )
}
const copied = ref(null)
let timer
async function copy(t) {
  const body = [
    t.message,
    ...t.claims.map((c) => c.text + ' [' + (ids(t).indexOf(c.id) + 1) + ']'),
    ...ids(t).map(
      (id, i) =>
        '[' +
        (i + 1) +
        '] ' +
        sourceFor(id).name +
        ' · ' +
        evidence[id].loc +
        ' · ' +
        evidence[id].detail +
        ' ' +
        link(id),
    ),
  ].join('\n')
  try {
    await navigator.clipboard.writeText(body)
  } catch {
    const el = document.createElement('textarea')
    el.value = body
    document.body.append(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    if (!ok) return window.prompt('复制以下内容', body)
  }
  copied.value = t
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = null), 1700)
}
function escape() {
  if (drawer.value) closeReader()
  else if (about.value) about.value = false
  else mobile.value = false
}
onMounted(() => {
  refreshConfig()
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') escape()
  })
})
</script>
<template>
  <div class="layout" :class="{ collapsed: !side, opened: mobile }">
    <nav class="rail" aria-label="功能入口">
      <button class="brand" title="返回论文问答" v-html="brand" @click="go(0)"></button>
      <button
        v-for="(p, i) of pages"
        :key="i"
        :title="p.name"
        :class="{ active: page === i }"
        @click="go(i)"
      >
        <component :is="p.icon" :size="18" />
      </button>
      <span class="grow"></span>
      <button title="使用说明" @click="about = true"><Info :size="18" /></button>
      <div class="avatar">演</div>
    </nav>
    <button
      class="veil mobile-only"
      v-if="mobile"
      @click="mobile = false"
      aria-label="关闭侧栏"
    ></button>
    <aside class="sidebar">
      <div class="sidehead">
        <strong>科研知识库</strong
        ><button class="icon-btn desktop" @click="side = false" title="收起侧栏">
          <PanelLeft /></button
        ><button class="icon-btn mobile-only" @click="mobile = false" title="关闭"><X /></button>
      </div>
      <button class="action new" @click="start"><Plus />新会话</button>
      <div class="sidescroll">
        <div class="caption">研究论文 <span>2</span></div>
        <section v-for="(p, k) of papers" :key="k" class="study">
          <button
            class="paper"
            :class="{ selected: k === work }"
            @click="choose(k)"
            :title="p.name"
          >
            <BookOpen :size="16" /><b>{{ p.name }}</b
            ><component :is="work === k ? ChevronDown : ChevronRight" :size="14" />
          </button>
          <div class="versions" v-if="work === k">
            <button
              v-for="id in [k + '1', k + '2', ...(k === 'B' ? ['B3'] : [])]"
              :key="id"
              @click="read(id)"
            >
              <FileText :size="14" />{{ sourceFor(id).name
              }}<small v-if="sourceFor(id).withdrawn" class="red">已撤回</small
              ><small v-else>{{ sourceFor(id).date.slice(0, 4) }}</small>
            </button>
          </div>
        </section>
        <div class="caption second">最近会话</div>
        <button
          v-for="(c, i) of history"
          :key="i"
          class="history"
          :class="{ current: selected === i && page === 0 }"
          @click="openChat(i)"
          :title="c.turns[0].question"
        >
          <MessageSquare :size="14" /><span>{{ c.turns[0].question }}</span>
        </button>
      </div>
      <button class="mode" @click="about = true">
        <i></i>{{ online ? config.model : '本地演示' }} <span class="grow"></span
        ><Info :size="14" />
      </button>
    </aside>
    <main :class="{ wide: page === 2 }">
      <header class="top">
        <button class="icon-btn mobile-only" title="打开资料" @click="mobile = true">
          <Menu />
        </button>
        <button v-if="!side" class="icon-btn desktop" @click="side = true" title="展开侧栏">
          <PanelLeft />
        </button>
        <button v-if="page !== 0" class="back" @click="go(0)">
          <ChevronRight :size="16" style="transform: rotate(180deg)" /><span class="desktop"
            >论文问答</span
          >
        </button>
        <h1>{{ pages[page].name }}</h1>
        <button
          class="model-toggle"
          :class="{ connected: online }"
          @click="about = true"
          title="选择问答模式"
        >
          <i></i>{{ online ? '模型' : '本地' }}<ChevronDown :size="13" />
        </button>
        <span v-if="page !== 2" class="topcontext">{{ paper.name }}</span>
        <span class="grow"></span>
        <button v-if="page !== 1" class="navlink" @click="go(1)">
          <Columns2 :size="16" />版本对比
        </button>
        <button v-if="page !== 2" class="navlink" @click="go(2)">
          <ClipboardCheck :size="16" />评测中心
        </button>
        <button v-if="page === 2" class="navlink" @click="about = true">
          <Info :size="16" />评测说明
        </button>
      </header>
      <section class="chat" v-show="page === 0">
        <div class="stream" ref="stream">
          <div class="welcome" v-if="!turns.length">
            <div v-html="brand"></div>
            <h2>想核对论文中的哪个结论？</h2>
            <p>{{ paper.name }} · {{ paper.info }}</p>
            <button v-for="q in paper.questions" :key="q" class="action" @click="submit(q)">
              {{ q }}<ArrowUpRight />
            </button>
          </div>
          <article class="thread" v-for="(t, j) in turns" :key="j">
            <div class="question">{{ t.question }}</div>
            <div class="assistant">
              <span v-html="brand"></span>科研助手<small class="answer-mode">{{
                t.mode === 'model'
                  ? t.model + ' · ' + (t.elapsed / 1000).toFixed(1) + ' 秒'
                  : t.fallback
                    ? '本地回退'
                    : '本地规则'
              }}</small
              ><small v-if="ids(t).length"
                ><BookOpen :size="13" />已引用 {{ ids(t).length }} 处证据</small
              >
            </div>
            <div class="content">
              <div class="redbox" v-if="t.fallback">
                模型未成功作答（{{ t.fallback }}），以下结果由本地规则生成。
              </div>
              <div class="meta-add" v-if="t.actionRepaired">
                系统已根据问题范围和可用证据调整回答方式。
              </div>
              <div v-if="t.addedFacts?.length" class="meta-add">
                系统已补充
                {{ t.addedFacts.map((k) => facts[k].id).join('、') }} 的证据，可点击编号核验。
              </div>
              <div class="message" v-if="t.message">{{ t.message }}</div>
              <div class="answer">
                <template v-for="c in t.claims" :key="c.id + c.measure">
                  <span
                    ><template v-for="(part, i) in parts(c.text)" :key="i"
                      ><strong v-if="i % 2">{{ part }}</strong
                      ><template v-else>{{ part }}</template></template
                    ></span
                  ><button
                    class="cite"
                    :title="sourceFor(c.id).name + ' · ' + evidence[c.id].loc"
                    @click="read(c.id)"
                  >
                    {{ ids(t).indexOf(c.id) + 1 }}</button
                  >{{ ' ' }}
                </template>
              </div>
              <div v-if="preview(t)" class="comparebox" :class="{ danger: t.work === 'B' }">
                <div class="conflict">
                  <span
                    ><TriangleAlert :size="16" />{{
                      t.work === 'A' ? '版本差异 · 统计口径变化' : '预印本已撤回 · 显著性变化'
                    }}</span
                  ><button @click="go(1)">完整对比<ChevronRight :size="14" /></button>
                </div>
                <table class="matrix">
                  <thead>
                    <tr>
                      <th>对比项</th>
                      <th v-for="id in [t.work + '1', t.work + '2']" :key="id">
                        <button @click="read(id)">
                          {{ sourceFor(id).name }}
                          <span class="cite">{{ ids(t).indexOf(id) + 1 }}</span>
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in compact(t)" :key="row[0]">
                      <td>{{ row[0] }}</td>
                      <td v-for="i in [1, 2]" :key="i">
                        <button
                          @click="read(row[i + 2])"
                          :class="
                            row[0] === '统计显著性'
                              ? row[i].startsWith('未')
                                ? 'neutral'
                                : 'positive'
                              : ''
                          "
                        >
                          {{ row[i] }}
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="sourcelist" v-if="t.claims.length">
                <button class="sourcechip" v-for="(id, i) in ids(t)" :key="id" @click="read(id)">
                  <FileSearch :size="14" />{{ i + 1 }}. {{ sourceFor(id).name }} ·
                  {{ id === 'B3' ? '声明' : evidence[id].loc
                  }}{{ id.endsWith('C') ? ' · CRP' : '' }}
                </button>
                <button class="icon-btn" @click="copy(t)" title="复制回答及出处">
                  <Check v-if="copied === t" /><Copy v-else /></button
                ><small v-if="copied === t">已复制</small>
              </div>
            </div>
          </article>
        </div>
        <div class="composer">
          <div class="processing" v-if="busy" role="status">
            <span>{{ config.model }} 正在核对版本与证据…</span
            ><button type="button" @click="stop">停止</button>
          </div>
          <div class="runline" v-else-if="online && turns.length">
            <span>模型模式 · {{ config.model }}</span
            ><button type="button" @click="submit(turns.at(-1).question, true)">
              用模型重答上一题
            </button>
          </div>
          <div class="suggestions" v-if="turns.length">
            <button v-for="q in suggestions" :key="q" @click="submit(q)">
              {{ q }}<ArrowUpRight :size="13" />
            </button>
          </div>
          <form @submit.prevent="submit()">
            <textarea
              ref="box"
              :disabled="!!busy"
              v-model="msg"
              @input="resize"
              @keydown.enter="
                (e) => {
                  if (!e.isComposing && !e.shiftKey) {
                    e.preventDefault()
                    submit()
                  }
                }
              "
              rows="1"
              placeholder="输入问题，核对论文结论与出处…"
              aria-label="输入论文问题"
              maxlength="500"
            ></textarea>
            <div class="formfoot">
              <label class="selector"
                ><BookOpen :size="14" /><select
                  aria-label="选择研究"
                  :value="work"
                  @change="choose($event.target.value, true)"
                >
                  <option v-for="(p, k) in papers" :key="k" :value="k">{{ p.name }}</option></select
                ><ChevronDown :size="14" /></label
              ><span class="grow"></span><small class="desktop">Shift + Enter 换行</small
              ><button
                type="submit"
                class="send"
                :disabled="!msg.trim() || !!busy"
                aria-label="发送问题"
              >
                <ArrowUp :size="20" />
              </button>
            </div>
          </form>
          <small
            >{{
              online
                ? '问题及相关公开证据将发送至 ' + config.hostname
                : '本地规则 · 提问不发送至模型服务'
            }}，仅供文献核对</small
          >
        </div>
      </section>
      <section v-if="page === 1" class="scrollview" ref="scroller">
        <div class="comparepage">
          <div class="titleline">
            <h2>{{ paper.name }}</h2>
            <span class="tag">版本已关联</span>
          </div>
          <p class="sub">{{ paper.author }} · {{ paper.relation }}</p>
          <div class="pair">
            <button v-for="id of [work + '1', work + '2']" :key="id" @click="read(id)">
              <div class="line">
                <FileText :size="17" /><b>{{ sourceFor(id).name }}</b
                ><span class="red" v-if="sourceFor(id).withdrawn">已撤回</span
                ><span class="grow"></span>{{ sourceFor(id).date }}<ArrowUpRight :size="15" />
              </div>
              <div class="titleen">{{ sourceFor(id).title }}</div>
              <small>{{ sourceFor(id).venue }}</small>
            </button>
          </div>
          <div class="notice">
            <TriangleAlert :size="17" />
            <div>
              <b>{{ work === 'A' ? '统计口径变化' : '预印本已撤回' }}</b>　{{ paper.note }}
              <button v-if="work === 'B'" class="blue" @click="read('B3')">查看撤回声明</button>
            </div>
          </div>
          <div class="titleline subhead">
            <h3>研究结果对照</h3>
            <span class="grow"></span
            ><label><input type="checkbox" v-model="filter" />只看差异</label>
          </div>
          <div class="comparebox">
            <table class="matrix full">
              <thead>
                <tr>
                  <th>对比项</th>
                  <th>预印本 v1</th>
                  <th>正式版</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in out" :key="row[0]">
                  <td><i v-if="row[5]"></i>{{ row[0] }}</td>
                  <td v-for="i of [1, 2]" :key="i">
                    <button @click="read(row[i + 2])">
                      {{ row[i] }} <FileSearch :size="14" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="sub hint">
            橙点表示报告内容有变化。点击数值可核验出处。{{
              work === 'A'
                ? 'HR 和风险差使用不同的无效值（1 和 0），不能直接比较数值大小。'
                : '显著性按 0.05 阈值判断。'
            }}
          </p>
        </div>
      </section>
      <Evaluation
        v-show="page === 2"
        :online="online"
        :provider="config.model"
        @running="evaluating = $event"
        @read="read"
        @explain="about = true"
      />
    </main>
    <Reader v-if="drawer" :id="drawer" @read="read" @close="closeReader" />
    <div class="shade" v-if="about" @click.self="about = false">
      <section class="dialog" role="dialog" aria-label="使用说明">
        <div class="line">
          <h2>问答与评测模式</h2>
          <span class="grow"></span><button class="icon-btn" @click="about = false"><X /></button>
        </div>
        <div class="modes">
          <button
            :class="{ chosen: !online }"
            :disabled="evaluating"
            @click="
              () => {
                if (online) switchMode()
                about = false
              }
            "
          >
            <strong>本地演示</strong><span>免密钥，按关键词和统计指标匹配已整理的论文证据。</span>
          </button>
          <button
            :class="{ chosen: online }"
            :disabled="!config.enabled || evaluating"
            @click="
              () => {
                if (!online) switchMode()
                about = false
              }
            "
          >
            <strong>模型问答 · {{ config.model || '未连接' }}</strong>
            <span
              >由模型理解提问、选择并组织证据，系统核对版本并填入原文数值。{{
                config.enabled ? '服务地址为 ' + config.hostname : '需本地服务与正确配置。'
              }}</span
            >
          </button>
        </div>
        <p v-if="evaluating">请先停止或完成当前评测，再切换模式。</p>
        <p v-if="!config.enabled">
          {{ config.reason }} 可在独立仓库的 .env.research.local 设置 DEEPSEEK_API_KEY，再刷新配置。
        </p>
        <p v-else>
          启用后，当前问题、同轮对话中上一条模型问题及公开证据将发送给所选服务，可能产生费用。已有回答保留原模式标记。配置状态不代表服务已联通。
        </p>
        <button class="text-action" :disabled="evaluating" @click="refreshConfig">刷新配置</button>
        <h3>引用核验</h3>
        <p>
          点击蓝色编号查阅证据。页面提供离线摘录或重排的表格，访问出版平台原文需要联网。演示不提供医疗建议。
        </p>
        <h3>评测范围</h3>
        <p>
          20
          道样例分别评估回答、原始意图、逐条引用和差异提示。回答检查必需观点、证据范围、提示和追问，意图标签单独统计。引用正确率覆盖全部交付观点，另报必需观点覆盖。差异提示仅统计应当提示口径或显著性变化的
          6 题。另有 6
          项故意篡改引用或状态，验证能否检出。标注来自本项目，未经独立复核。结果不代表模型准确率或任意论文的泛化能力。
        </p>
        <p>自动检查不覆盖自由文本的全部语义、禁止表述和外部链接可用性，请结合人工核验。</p>
      </section>
    </div>
  </div>
</template>
