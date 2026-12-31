<script setup lang="ts">
import { ref, computed } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import { bench, standardDescription, factLabel, standardAnchor } from '../../domain/paperBench'
import {
  type Book,
  publishSet,
  submitStandard,
  type ReviewInput,
} from '../../application/evaluations'
import {
  type Case,
  type Dataset,
  parseCases,
  datasetKey,
  sampleCases,
} from '../../domain/evaluations'
import { presetId, presetName } from '../../domain/paperSources'
import { useSession } from '../../application/session'

const p = defineProps<{
  book: Book
  correction?: NonNullable<Book['standards']>[number]
  previous?: Dataset
  initial: string
  sample?: { app: string; answer: string; draftId?: string }
}>()
const emit = defineEmits<{ published: [Dataset]; submitted: [string] }>()
const s = useSession()
const blank = () => ({ id: '', question: '', expected: '', evidence: '' })
const ordinary = computed(() => p.book.libraries.filter((l) => !l.research))
const research = computed(() => p.book.libraries.filter((l) => l.research && l.id !== presetId))
const prior = p.previous?.rows[0]
const origin = p.sample || prior?.review
const turn = computed(
  () =>
    origin &&
    s.data?.agents
      .find((a) => a.id === origin.app)
      ?.turns.find(
        (t) =>
          t.answerId === origin.answer && t.paper?.library === (p.previous?.library || p.initial),
      ),
)
const review = ref<ReviewInput>({
  draftId: p.sample?.draftId,
  app: origin?.app || '',
  answer: origin?.answer || '',
  id: prior?.id || 'QA-01',
  action: prior?.review?.action || '回答',
  expected: prior?.expected || '',
  condition: prior?.review?.condition || '',
  forbid: prior?.review?.forbid || '',
  claims:
    turn.value?.paper?.facts
      .filter((f) =>
        prior?.review?.anchors.some((a) => a.path === f.source.path && a.quote === f.source.quote),
      )
      .map((f) => f.id) || [],
  endpoint: prior?.review?.gold?.endpoint || '',
  optional: prior?.review?.gold?.optional || '',
  risk: prior?.review?.gold?.risk || '中',
  equivalents: {},
  ...p.correction?.own?.input,
})
const priorQuestion = computed(
  () =>
    s.data?.agents
      .find((a) => a.id === origin?.app)
      ?.turns.find(
        (x) => x.id === turn.value?.paper?.execution?.parent && x.thread === turn.value?.thread,
      )?.question,
)
const equivalents = ref<Record<string, string>>({ ...review.value.equivalents })
const facts = computed(() => turn.value?.paper?.facts ?? [])
if (!p.correction)
  for (const e of prior?.review?.gold?.equivalents ?? []) {
    const alt = facts.value.find(
      (f) => f.source.path === e.source.path && f.source.quote === e.source.quote,
    )
    const source = prior!.review!.anchors[e.primary]
    const main = facts.value.find(
      (f) => f.source.path === source.path && f.source.quote === source.quote,
    )
    if (alt && main) equivalents.value[alt.id] = main.id
  }
const name = ref(p.correction?.name || p.previous?.name || '')
const library = ref(
  p.previous?.library || p.initial || ordinary.value[0]?.id || p.book.libraries[0]?.id || '',
)
const material = computed(() => p.book.libraries.find((l) => l.id === library.value))
const paper = computed(() => library.value === presetId || !!material.value?.research)
const pack = ref<'70' | '20' | '50'>(
  p.previous?.rows.length === 20 ? '20' : p.previous?.rows.length === 50 ? '50' : '70',
)
const preview = computed(() =>
  bench.filter((q) => pack.value === '70' || !!q.original === (pack.value === '20')),
)
const rows = ref<Case[]>(p.previous ? structuredClone(p.previous.rows) : [blank()])
const json = ref(''),
  error = ref(''),
  saving = ref(false)
function fill() {
  rows.value = structuredClone(sampleCases)
  name.value ||= '差旅制度'
  error.value = ''
}
function load() {
  try {
    const parsed = parseCases(
      JSON.parse(json.value),
      material.value!.docs.map((d) => d.key),
    )
    rows.value = parsed
    error.value = ''
  } catch (e) {
    error.value =
      e instanceof SyntaxError ? 'JSON 格式有误，请检查数组与引号' : (e as Error).message
  }
}
async function upload(e: Event) {
  const el = e.target as HTMLInputElement,
    file = el.files?.[0]
  el.value = ''
  if (!file) return
  if (file.size > 2000000) {
    error.value = '文件不能超过 2 MB'
    return
  }
  try {
    json.value = await file.text()
    load()
  } catch {
    error.value = '读取失败，请重新选择文件'
  }
}
async function publish() {
  if (saving.value) return
  saving.value = true
  try {
    if (origin) {
      const pairs = Object.fromEntries(
        Object.entries(equivalents.value).filter(
          ([k, v]) => review.value.claims.includes(v) && !review.value.claims.includes(k),
        ),
      )
      const ticket = await submitStandard(s.data!.context, {
        name: name.value,
        library: library.value,
        previous: p.previous && datasetKey(p.previous),
        rows: [],
        review: { ...review.value, equivalents: pairs },
      })
      emit('submitted', ticket)
      return
    }
    const d = await publishSet(s.data!.context, {
      name: name.value,
      library: library.value,
      previous: p.previous && datasetKey(p.previous),
      pack: paper.value && !origin ? pack.value : undefined,

      rows: rows.value,
    })
    emit('published', d)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <section class="panel stack">
    <div class="line">
      <h2>{{ previous ? '编辑题集 · 发布 v' + (previous.version + 1) : '新建题集' }}</h2>
      <small>发布后保留历史版本</small>
    </div>
    <div class="pair">
      <label>题集名称<input v-model="name" maxlength="80" placeholder="例如 差旅制度" /></label>
      <label
        >绑定资料<select v-model="library" :disabled="!!previous || !!origin" @change="error = ''">
          <option v-for="l in ordinary" :key="l.id" :value="l.id">
            {{ l.name }} · {{ l.docs.length }} 份
          </option>
          <option v-if="p.book.libraries.some((l) => l.id === presetId)" :value="presetId">
            {{ presetName }} · 历史回放
          </option>
          <option v-for="l in research" :key="l.id" :value="l.id">{{ l.name }} · 科研库</option>
        </select></label
      >
    </div>
    <template v-if="origin">
      <h3>原答入集 · 待审核草稿</h3>
      <p v-if="!turn?.paper" role="alert">原回答不可用，无法继续发布。</p>
      <template v-else>
        <p v-if="correction" class="callout">退回意见 · {{ correction.decision?.note }}</p>
        <small>上文 · {{ priorQuestion || '无' }}</small>
        <strong>{{ turn.question }}</strong>
        <div class="pair">
          <label
            >目标终点<input
              v-model="review.endpoint"
              maxlength="160"
              placeholder="例如 肺炎发生率与组间差异"
          /></label>
          <label
            >风险级别<select v-model="review.risk">
              <option>低</option>
              <option>中</option>
              <option>高</option>
            </select></label
          >
        </div>
        <div class="pair">
          <label>独立题号<input v-model.trim="review.id" maxlength="60" /></label>
          <label
            >应答方式<select v-model="review.action" @change="review.claims = []">
              <option>回答</option>
              <option>拒答</option>
              <option>澄清</option>
            </select></label
          >
        </div>
        <label
          >必答内容<input
            v-model="review.expected"
            maxlength="500"
            placeholder="逐项核对的关键词，用 | 分隔"
        /></label>
        <label
          >可选事实<input
            maxlength="500"
            placeholder="用于人工核验，不作为必答关键词"
            v-model="review.optional"
        /></label>
        <label
          >禁答内容<input
            v-model="review.forbid"
            maxlength="500"
            placeholder="不得出现的词句，用 | 分隔"
        /></label>
        <label
          >拒答或澄清条件<input
            v-model="review.condition"
            maxlength="500"
            placeholder="说明何时不能给出结论"
        /></label>
        <template v-if="review.action === '回答'">
          <strong>可接受稿件与必需证据</strong>
          <label class="check" v-for="f in turn.paper.facts" :key="f.id">
            <input v-model="review.claims" type="checkbox" :value="f.id" />{{ f.id }} ·
            {{ f.label }} · 第 {{ f.source.page }} 页 · {{ f.text }}</label
          >
          <template v-if="review.claims.length">
            <label
              v-for="f in facts.filter((f) => !review.claims.includes(f.id))"
              :key="f.id + 'equiv'"
              >{{ f.id }} 等价证据
              <select v-model="equivalents[f.id]">
                <option value="">不接受替代</option>
                <option v-for="id in review.claims" :key="id" :value="id">可替代 {{ id }}</option>
              </select>
            </label>
          </template>
          <p v-if="!turn.paper.facts.length">原答没有引用，请选择拒答或澄清，或补齐材料后重问。</p>
        </template>
        <small
          >提交后，另一名有权限的库编辑可查看题干、上文、标准和所选证据片段。原答仅供核对，不会写入标准。</small
        >
        <small>按关键词和指定证据评分。拒答与澄清均要求无引用，并匹配对应必答内容。</small>
      </template>
    </template>
    <template v-else-if="paper">
      <label
        >导入科研题包<select v-model="pack">
          <option value="70">完整 70 题（原 20 + 扩展 50）</option>
          <option value="20">原 20 题</option>
          <option value="50">扩展 50 题</option>
        </select></label
      >
      <p>
        保留原题号、预期观点、上轮条件和屏蔽规则。{{
          library === presetId ? '仅回放旧版示范摘录。' : '仅使用匹配的回归原件。'
        }}
      </p>
      <details>
        <summary>查看题目与审核标准 · {{ preview.length }} 题</summary>
        <div class="matrix">
          <details v-for="c in preview" :key="c.id">
            <summary>{{ c.id }}　{{ c.question }}</summary>
            <p>
              上文 · {{ c.previous || '无' }}　{{ standardDescription(c).action }} ·
              {{ standardDescription(c).versions.join('、') || '不限定稿别' }}
            </p>
            <p>必答 · {{ standardDescription(c).expected }}</p>
            <p>禁答 · {{ standardDescription(c).forbid }}</p>
            <p v-for="k in c.required" :key="k">{{ factLabel(k) }} · {{ standardAnchor(k) }}</p>
            <p>
              缺证据时仅说明可验证范围，无法定位研究时先澄清。{{
                c.remove.length ? '屏蔽 ' + c.remove.join('、') : ''
              }}
            </p>
          </details>
        </div>
      </details>
    </template>
    <template v-else>
      <details>
        <summary>导入 JSON</summary>
        <p>
          每题必填 id、question。expected 的关键词用 | 分隔，evidence
          填下方资料中的版本编号。校验成功后替换当前草稿。
        </p>
        <textarea
          v-model="json"
          rows="4"
          aria-label="题集 JSON"
          :placeholder="JSON.stringify([sampleCases[0]])"
        />
        <div class="line">
          <button class="action" @click="load">校验并导入</button
          ><input
            aria-label="选择 JSON 文件"
            type="file"
            accept=".json,application/json"
            @change="upload"
          />
        </div>
      </details>
      <div class="line">
        <strong>题目 · {{ rows.length }}</strong
        ><button v-if="library === 'A'" class="text-action" @click="fill">填入差旅示例</button>
      </div>
      <div class="matrix">
        <div v-for="(q, i) in rows" :key="i" class="qrow">
          <input v-model="q.id" :aria-label="'题号 ' + (i + 1)" placeholder="题号" />
          <input v-model="q.question" :aria-label="'问题 ' + (i + 1)" placeholder="问题" />
          <input
            v-model="q.expected"
            :aria-label="'预期关键词 ' + (i + 1)"
            placeholder="关键词，用 | 分隔"
          />
          <select v-model="q.evidence" :aria-label="'预期证据 ' + (i + 1)">
            <option value="">不指定证据</option>
            <option v-for="d in material?.docs" :key="d.key" :value="d.key">
              {{ d.key }} · {{ d.name }}
            </option>
          </select>
          <button :aria-label="'删除第 ' + (i + 1) + ' 题'" @click="rows.splice(i, 1)">
            <Trash2 :size="16" />
          </button>
        </div>
      </div>
      <button class="text-action" :disabled="rows.length >= 500" @click="rows.push(blank())">
        <Plus :size="15" />添加题目
      </button>
    </template>
    <p role="alert" v-if="error">{{ error }}</p>
    <div class="line">
      <button
        class="action primary"
        :disabled="saving || (!!origin && !turn?.paper)"
        @click="publish"
      >
        {{ origin ? '提交独立复核' : '发布题集' }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.matrix {
  display: grid;
  gap: 8px;
  max-height: 44vh;
  overflow: auto;
}
.qrow {
  display: grid;
  grid-template-columns: 1fr 2.3fr 1.7fr 2fr 24px;
  gap: 8px;
  min-width: 560px;
}
textarea {
  margin-block: 12px;
  width: 100%;
}
details p {
  margin-top: 12px;
}
</style>
