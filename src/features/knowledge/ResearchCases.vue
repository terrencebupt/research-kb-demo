<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  FlaskConical,
  ShieldAlert,
} from 'lucide-vue-next'
import gold from '../../../docs/research/research-gold.json' with { type: 'json' }
import report from '../../../docs/research/p6-results.json'
import { score, errors } from '../../../research/evaluation.mjs'
import { evidence, sourceFor } from '../../../research/data.mjs'
import './library.css'
const topics = [
  {
    name: '四药联合治疗',
    tag: '统计口径变化',
    ids: ['A01', 'A02', 'A05', 'A07', 'A10'],
    labels: ['当前结论', '只看预印本', '死亡人数', '纠正错引', '缺少预印本'],
  },
  {
    name: '穿心莲提取物',
    tag: '显著性变化',
    ids: ['B01', 'B02', 'B04', 'B05', 'B07'],
    labels: ['当前结论', '追溯数值', '撤回原因', '无变化对照', '同表错行'],
  },
]
const examples = [
  '将正式版 HR 的出处换成预印本',
  '将图 2B 换成同版的图 3',
  '把肺炎发生率指向 CRP 行',
  '删除预印本撤回提示',
  '保留正式版标签，链接跳到预印本',
  '保留观点，删除正式版引用',
]
const med = 'https://www.medrxiv.org/content/medrxiv/early/2021/'
const pdf: Record<string, string> = {
  A1: med + '07/10/2021.07.06.21260085.full.pdf#page=21',
  A2: 'https://pmc-oa-opendata.s3.amazonaws.com/PMC8686571.1/PMC8686571.1.pdf#page=3',
  B1: med + '07/11/2021.07.08.21259912.full.pdf#page=12',
  B2: 'https://cdn.fortunescholar.org/articles/efficacy-and-safety-of-andrographis-paniculata-extract-in-patients-with-mild.pdf#page=3',
  B3: med + '08/05/2021.07.08.21259912.full.pdf#page=1',
}
pdf.A3 = pdf.A2.replace('#page=3', '#page=8')
pdf.B1C = pdf.B1
pdf.B2C = pdf.B2
const tab = ref(0),
  index = ref(0),
  current = ref(0),
  inject = ref(false)
const topic = computed(() => topics[tab.value])
const fault = computed(() => (tab.value === 2 ? gold.faults[index.value] : undefined))
const question = computed(() =>
  gold.cases.find((c) => c.id === (fault.value?.base_case || topic.value.ids[index.value]))!,
)
const result = computed(() => score(question.value, inject.value ? fault.value : undefined))
const claim = computed(() => result.value.output.claims[current.value])
const source = computed(() => (claim.value?.dest ? sourceFor(claim.value.dest) : undefined))
const line = computed(() => (claim.value?.dest ? evidence[claim.value.dest] : undefined))
function choose(n: number, i = 0) {
  tab.value = n
  index.value = i
  current.value = 0
  inject.value = false
}
function swap() {
  inject.value = !inject.value
  const selected = result.value.output.claims.findIndex(
    (c) => c.id === fault.value?.source || c.dest === fault.value?.replace_with,
  )
  current.value = Math.max(0, selected)
}
</script>
<template>
  <div class="kb view examples">
    <slot name="navigation">
      <header>
        <BookOpen :size="24" class="brand" />
        <h1>论文版本核验</h1>
        <span class="caption">公开案例 · 本地运行 · 无需密钥</span>
        <span class="caption push">点击回答中的观点，核对对应版本与原文</span>
      </header>
    </slot>
    <nav>
      <button v-for="(t, i) in topics" :key="t.name" :aria-pressed="tab === i" @click="choose(i)">
        {{ t.name }}<small>{{ t.tag }}</small>
      </button>
      <button :aria-pressed="tab === 2" @click="choose(2)">
        <FlaskConical :size="16" />错引测试
      </button>
    </nav>
    <div class="tools controls">
      <template v-if="topic">
        <button
          v-for="(text, i) in topic.labels"
          :key="text"
          class="option"
          :aria-pressed="index === i"
          @click="choose(tab, i)"
        >
          {{ text }}
        </button>
      </template>
      <template v-else>
        <select
          class="field"
          aria-label="选择错误类型"
          :value="index"
          @change="choose(2, Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="(text, i) in examples" :key="text" :value="i">{{ text }}</option>
        </select>
        <button class="action primary" @click="swap">
          {{ inject ? '恢复正确引用' : '注入错误' }}
        </button>
        <strong role="status" :class="{ warn: inject }">{{
          inject
            ? '评分器检出 · ' + result.errors.map((k) => errors[k]).join('、')
            : '原始回答 · ' + (result.pass ? '通过' : '未通过')
        }}</strong>
      </template>
    </div>
    <div class="split">
      <section>
        <h2>{{ question.question }}</h2>
        <div class="callout" v-if="inject && fault">
          <ShieldAlert :size="18" />错误示例 · {{ examples[index] }}。应核对{{
            sourceFor(fault.source).name
          }}的 {{ evidence[fault.source].loc }}，{{ evidence[fault.source].label }}。
        </div>
        <div class="callout" v-else-if="result.output.message">{{ result.output.message }}</div>
        <button
          v-for="(c, i) in result.output.claims"
          :key="i"
          class="claim"
          :aria-pressed="current === i"
          @click="current = i"
        >
          <span
            ><b
              >[{{ i + 1 }}] {{ c.dest ? sourceFor(c.id).name : '缺失引用'
              }}{{ c.dest && sourceFor(c.id).withdrawn ? ' · 已撤回' : '' }}</b
            ><small>{{ c.dest ? evidence[c.id].loc : '' }} <ChevronRight :size="15" /></small></span
          >{{ c.text }}
        </button>
      </section>
      <aside v-if="source && line && claim.dest" class="section">
        <div class="tools">
          <BookOpen :size="17" />
          <h3>出处核验 · [{{ current + 1 }}]</h3>
          <a class="push" :href="pdf[claim.dest]" target="_blank" rel="noreferrer"
            >原始 PDF · 需联网 <ArrowUpRight :size="14"
          /></a>
        </div>
        <p class="meta">{{ source.name }} · {{ source.venue }} · {{ source.date }}</p>
        <p class="title">{{ source.title }}</p>
        <p class="caption">DOI {{ source.doi }}</p>
        <div class="subtle">
          <b>{{ line.loc }} · {{ line.label }}</b>
          <p>{{ line.detail }}</p>
          <table v-if="line.rows">
            <thead>
              <tr>
                <th v-for="col in line.cols" :key="col">{{ col }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in line.rows" :key="i" :class="{ hit: line.highlight === i }">
                <td v-for="(v, j) in row" :key="j">{{ v }}</td>
              </tr>
            </tbody>
          </table>
          <blockquote v-else>{{ line.quote }}<br />{{ line.excerpt }}</blockquote>
        </div>
        <small>此处展示摘录或重排的表格。上传原件后，可在库内定位到 PDF 对应行。</small>
      </aside>
      <aside v-else class="section warn">该观点缺失引用，无法核验。请恢复正确引用。</aside>
    </div>
    <footer class="section">
      <div>
        <CheckCircle2 :size="18" />已保存的入库实测 · {{ report.model }} · {{ report.date }}
      </div>
      <span
        >整题通过 <b>{{ report.fusion.passed }}/{{ report.fusion.n }}</b></span
      >
      <span
        >版本不符 <b>{{ report.fusion.wrong }}/{{ report.fusion.n }}</b></span
      >
      <span
        >原文落点 <b>{{ report.fusion.landed }}/{{ report.fusion.links }}</b></span
      >
      <button class="text-action" @click="choose(2)">检验评分器 <ChevronRight :size="14" /></button>
    </footer>
    <details class="metrics">
      <summary>如何判定错引？为什么有 1 题未通过？</summary>
      <p>
        逐条核对研究、发表版本、终点、统计指标和实际跳转位置。试试「错引测试」中的「保留正式版标签，链接跳到预印本」。观点没有改，点开的文件却变了。
      </p>
      <p>
        上方为真实 PDF 入库后的历史成绩。两项研究共 6 份原件，经过人工关联。66 题调用模型，4
        题在本地澄清或拒答。唯一未通过的 A01 多给出预印本第 21 页的 aRR
        0.62，原文有依据，但旧标注没有收录，保留扣分。
      </p>
    </details>
    <p class="caption">
      本页用固定证据演示出处核验，不会调用模型。只有点击原始 PDF
      才会访问外部网站。完整平台支持上传论文和库内问答。
    </p>
  </div>
</template>
<style scoped>
.examples {
  padding: 22px 0 40px;
  font-size: 14px;
  line-height: 1.6;
  container-type: inline-size;
}
header,
nav,
nav button,
.tools,
.claim span,
small,
footer,
footer div,
a,
.callout,
footer button {
  display: flex;
  align-items: center;
  gap: 9px;
}
header,
.tools,
footer {
  flex-wrap: wrap;
}
header {
  gap: 15px;
}
nav {
  border-bottom: 1px solid var(--line);
  gap: 28px;
  margin-top: 12px;
  flex-wrap: wrap;
}
nav button {
  padding: 12px 0;
  font-size: 15px;
  font-weight: 600;
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  color: var(--kb-accent);
  border-color: currentColor;
}
small {
  color: var(--secondary);
  font-size: 12px;
  font-weight: 400;
}
.controls {
  margin: 17px 0;
}
.option {
  font-size: 13px;
  border: 1px solid var(--line);
  border-radius: 20px;
  padding: 5px 14px;
}
.option:hover,
.option[aria-pressed='true'] {
  background: var(--tint);
  color: var(--kb-accent);
  border-color: #afc1f9;
}
.split {
  display: grid;
  grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
section {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.claim {
  display: grid;
  gap: 5px;
  padding: 12px 16px;
  text-align: left;
  border: 1px solid var(--line);
  border-radius: 12px;
  line-height: 1.65;
}
.claim span,
footer {
  justify-content: space-between;
}
.claim b,
.meta,
aside a,
footer b {
  color: var(--kb-accent);
}
.claim:hover,
.claim[aria-pressed='true'] {
  border-color: #91aaf2;
  background: #f6f9ff;
}
.callout {
  color: #8d500b;
  background: #fff6e5;
  padding: 9px 14px;
  border-radius: 9px;
}
aside {
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
}
aside .subtle {
  display: grid;
  gap: 7px;
  overflow: auto;
  font-size: 13px;
  min-width: 0;
}
.title {
  font-weight: 500;
}
.hit,
blockquote {
  color: #204baa;
  background: #e5ecff;
}
blockquote {
  border-left: 3px solid #6085d8;
  margin: 0;
  padding: 10px;
}
table {
  border-spacing: 0;
  text-align: left;
}
td,
th {
  padding: 6px;
  font-size: 12px;
}
.warn {
  color: #b94d23;
}
footer.section {
  margin: 17px 0 10px;
  padding: 14px 18px;
}
footer b {
  font-size: 17px;
}
@container (max-width:880px) {
  .split {
    grid-template-columns: 1fr;
  }
  nav {
    gap: 14px;
  }
  nav small {
    display: none;
  }
}
.brand,
summary {
  color: var(--kb-accent);
}
summary {
  cursor: pointer;
  font-weight: 500;
}
.metrics {
  font-size: 13px;
  margin: 12px 0;
}
.metrics p {
  margin: 8px 0;
  color: var(--secondary);
}
.claim,
select {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
@container (max-width: 540px) {
  .split {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  nav {
    gap: 9px;
  }
  nav button {
    font-size: 13px;
    gap: 3px;
  }
  .section {
    padding: 14px;
  }
  header .push {
    margin-left: 0;
  }
  .claim {
    padding: 10px 12px;
  }
  footer.section {
    padding: 12px;
  }
}
</style>
