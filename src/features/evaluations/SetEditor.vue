<script setup lang="ts">
import { ref, computed } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import { type Book, publishSet } from '../../application/evaluations'
import {
  type Case,
  type Dataset,
  parseCases,
  datasetKey,
  sampleCases,
} from '../../domain/evaluations'
import { presetId, presetName } from '../../domain/paperSources'
import { useSession } from '../../application/session'

const p = defineProps<{ book: Book; previous?: Dataset; initial: string }>()
const emit = defineEmits<{ published: [Dataset] }>()
const s = useSession()
const blank = () => ({ id: '', question: '', expected: '', evidence: '' })
const ordinary = computed(() => p.book.libraries.filter((l) => !l.research))
const research = computed(() => p.book.libraries.filter((l) => l.research && l.id !== presetId))
const name = ref(p.previous?.name || '')
const library = ref(p.previous?.library || p.initial || ordinary.value[0]?.id || presetId)
const material = computed(() => p.book.libraries.find((l) => l.id === library.value))
const paper = computed(() => library.value === presetId || !!material.value?.research)
const pack = ref<'70' | '20' | '50'>('70')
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
    const d = await publishSet(s.data!.context, {
      name: name.value,
      library: library.value,
      previous: p.previous && datasetKey(p.previous),
      pack: paper.value ? pack.value : undefined,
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
        >绑定资料<select v-model="library" :disabled="!!previous" @change="error = ''">
          <option v-for="l in ordinary" :key="l.id" :value="l.id">
            {{ l.name }} · {{ l.docs.length }} 份
          </option>
          <option :value="presetId">{{ presetName }} · 公开示范</option>
          <option v-for="l in research" :key="l.id" :value="l.id">{{ l.name }} · 科研库</option>
        </select></label
      >
    </div>
    <template v-if="paper">
      <label
        >导入科研题包<select v-model="pack">
          <option value="70">完整 70 题（原 20 + 扩展 50）</option>
          <option value="20">原 20 题</option>
          <option value="50">扩展 50 题</option>
        </select></label
      >
      <p>
        保留原题号、预期观点、上轮条件和屏蔽规则。{{
          library === presetId ? '发布时关联公开示范助手。' : '仅使用匹配的回归原件。'
        }}
      </p>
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
      <button class="action primary" :disabled="saving" @click="publish">发布题集</button>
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
