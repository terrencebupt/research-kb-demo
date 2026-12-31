<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import type { Execution } from '../../domain/paperExecution'
import {
  flowRows,
  flowSteps,
  flowState,
  nodesFor,
  evidenceName,
  evidenceCode,
  type TraceView,
} from '../../domain/traceProjection'
const props = defineProps<{ view: TraceView; run: Execution; step: number }>()
const emit = defineEmits<{ select: [n: number]; evidence: [claim: string] }>()
const inspect = ref<HTMLElement>(),
  fragment = ref<HTMLElement>()
const only = ref(false),
  selected = ref(''),
  raw = ref(false),
  rail = ref<HTMLElement>()
const snap = computed(() => props.view.snapshot)
const list = computed(() => nodesFor(props.run, props.view))
const current = computed(() => list.value.find((x) => x.n === props.step) ?? list.value[0])
const shown = computed(() => list.value.filter((x) => !only.value || x.flag))
const rows = computed(() =>
  snap.value && flowSteps.includes(props.step) ? flowRows(snap.value, props.step) : [],
)
const entry = computed(() => rows.value.find((x) => x.id === selected.value))
const record = computed(() => snap.value?.evidence[selected.value])
const reference = computed(() => snap.value?.nodes[7]?.output.find((x) => x.id === selected.value))
const source = computed(() => {
  const e = record.value
  return (
    e &&
    props.view.originals?.find(
      (x) =>
        x.item === e.item &&
        x.library === e.library &&
        x.v === e.v &&
        x.page === e.page &&
        x.anchorStart === e.anchorStart &&
        x.fingerprint === e.fingerprint &&
        x.index === e.index,
    )
  )
})
const finding = computed(() =>
  props.view.diagnosis?.findings.filter(
    (x) => x.first === props.step || x.missed === props.step || x.affected.includes(props.step),
  ),
)
watch(selected, async (id) => {
  if (!id) return
  await nextTick()
  fragment.value?.scrollIntoView({ block: 'nearest' })
})
function follow(id: string, n: number) {
  selected.value = id
  move(n)
}
function move(n: number) {
  if (!shown.value.some((x) => x.n === n)) only.value = false
  emit('select', n)
}
function filter() {
  only.value = !only.value
  if (only.value && !current.value?.flag && shown.value.length) move(shown.value[0].n)
}
watch(
  () => props.step,
  async () => {
    if (!entry.value) selected.value = ''
    raw.value = false
    if (inspect.value) inspect.value.scrollTop = 0
    if (only.value && !current.value?.flag) only.value = false
    await nextTick()
    const el = rail.value?.querySelector<HTMLElement>('[aria-current=true]')
    if (el && rail.value) {
      const box = rail.value.getBoundingClientRect(),
        r = el.getBoundingClientRect()
      if (r.top < box.top || r.bottom > box.bottom) rail.value.scrollTop += r.top - box.top - 20
      if (r.left < box.left || r.right > box.right) rail.value.scrollLeft += r.left - box.left - 10
    }
  },
  { immediate: true },
)
</script>
<template>
  <div class="trace-work">
    <p v-if="!snap || view.reason || snap.truncated" class="notice">
      {{ view.reason || snap?.truncated || '仅有原始步骤摘要，无法核对候选去向。' }}
    </p>
    <div v-if="current" class="trace-grid">
      <aside>
        <button
          v-if="!view.blind"
          class="toggle"
          :aria-pressed="only"
          :disabled="!list.some((x) => x.flag)"
          @click="filter"
        >
          {{ only ? '全部节点' : '只看异常' }} · {{ shown.length }}
        </button>
        <nav ref="rail" aria-label="执行节点">
          <button
            v-for="x in shown"
            :key="x.n"
            :aria-current="current.n === x.n"
            :class="{ risk: x.flag && x.flag !== '受影响' }"
            @click="move(x.n)"
          >
            <span>{{ snap ? 'N' : '' }}{{ String(x.n).padStart(2, '0') }}</span
            ><b>{{ x.title }}</b
            ><small>{{ x.flag || x.state }}</small>
          </button>
        </nav>
      </aside>
      <section ref="inspect" class="inspect">
        <div class="spread">
          <strong
            >{{ snap ? 'N' : '' }}{{ String(current.n).padStart(2, '0') }}　{{
              current.title
            }}</strong
          >
          <div>
            <button :disabled="current.n === 1" @click="move(current.n - 1)">上一步</button
            ><button :disabled="current.n === list.length" @click="move(current.n + 1)">
              下一步
            </button>
          </div>
        </div>
        <small
          >{{ current.state }} ·
          {{
            view.replay
              ? '隔离回放，未计时'
              : current.ms === undefined
                ? '耗时未采集'
                : current.ms + ' ms'
          }}
          {{ current.started ? new Date(current.started).toLocaleString() : '' }} · r{{
            run.revision
          }}</small
        >
        <div class="io">
          <div>
            <b>输入</b>
            <p>{{ current.input }}</p>
          </div>
          <div>
            <b>输出</b>
            <p>{{ current.output }}</p>
          </div>
        </div>
        <template v-if="!view.blind">
          <p v-if="current.why && current.why !== '未单独判定'">{{ current.why }}</p>
          <div class="reason" v-for="f in finding" :key="f.fact">
            <b
              >{{ f.first === current.n ? f.kind : f.missed === current.n ? '漏拦截' : '受影响' }} ·
              {{ f.fact }}</b
            >
            <p>{{ f.difference }}</p>
            <p>上游依据 · {{ f.upstream }}</p>
            <p v-if="f.first === current.n">建议核查 · {{ f.next }}</p>
            <button v-if="f.first && f.first !== current.n" @click="move(f.first)">
              返回首次偏差
            </button>
            <span v-if="f.affected.length">影响节点</span
            ><button v-for="n in f.affected" :key="n" @click="move(n)">
              N{{ String(n).padStart(2, '0') }}
            </button>
          </div></template
        >
        <template v-if="snap && flowSteps.includes(step)">
          <div class="spread">
            <b>候选流转 · {{ rows.length }} 条</b><small>选择证据查看原文与去向</small>
          </div>
          <div class="matrix" v-if="rows.length">
            <table>
              <thead>
                <tr>
                  <th>证据</th>
                  <th v-for="n in flowSteps" :key="n">
                    <button @click="move(n)">N0{{ n }}</button>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="x in rows" :key="x.id" :class="{ chosen: selected === x.id }">
                  <td>
                    <button
                      :aria-pressed="selected === x.id"
                      @click="selected = x.id === selected ? '' : x.id"
                    >
                      <b>{{ evidenceCode(snap, x.id) }}</b> {{ evidenceName(snap, x.id) }}
                    </button>
                    <small v-if="x.row.reason">{{ x.row.reason }}</small>
                  </td>
                  <td v-for="n in flowSteps" :key="n" :class="{ now: step === n }">
                    <button @click="follow(x.id, n)">
                      {{ flowState(snap, n, x.id) }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="record && entry" ref="fragment" class="fragment">
            <b>{{ evidenceCode(snap, selected) }} · {{ evidenceName(snap, selected) }}</b>
            <p>
              {{ entry.row.via }} · v{{ record.v }} · {{ record.arm }} {{ record.window }}
              {{ entry.row.score === undefined ? '' : '分数 ' + entry.row.score }}
            </p>
            <blockquote>
              {{
                entry.row.excerpt ||
                reference?.excerpt ||
                source?.quote ||
                '该行没有可用的原文片段。'
              }}
            </blockquote>
            <RouterLink
              v-if="source?.path.startsWith('/knowledge/')"
              :to="source.path"
              target="_blank"
              rel="noopener"
              >打开授权原文 ↗</RouterLink
            >
            <p v-if="record.fingerprint">指纹 · {{ record.fingerprint }}</p>
            <button v-if="reference?.claim" @click="emit('evidence', reference.claim)">
              核对 {{ reference.claim }} 的实际引用
            </button>
          </div></template
        >
        <div v-if="step === 12 && snap">
          <button
            v-for="b in snap.generation?.bindings"
            :key="b.claim"
            @click="emit('evidence', b.claim)"
          >
            {{ b.claim }} · 核对原文
          </button>
        </div>
        <template v-if="step === 13 && snap">
          <button
            v-if="!view.blind && snap.generation?.grade?.supplement"
            @click="emit('evidence', snap.generation.grade.supplement.claim)"
          >
            核对 {{ snap.generation.grade.supplement.claim }} 标注与落点
          </button>
          <p v-for="(a, i) in snap.generation?.grade?.assertions" :key="i">
            {{ a.name }} · {{ a.verdict }} · 分母贡献 {{ a.denominator
            }}<template v-if="!view.blind"> · {{ a.expected }} / {{ a.actual }}</template>
          </p></template
        >
        <dl>
          <template v-for="(v, k) in current.fields" :key="k"
            ><template v-if="v !== undefined"
              ><dt>{{ k }}</dt>
              <dd>
                {{
                  Array.isArray(v)
                    ? v.join('、') || '无'
                    : typeof v === 'boolean'
                      ? v
                        ? '是'
                        : '否'
                      : v
                }}
              </dd></template
            ></template
          >
        </dl>
        <button v-for="n in current.parents" :key="n" @click="move(n)">
          上游 · {{ list[n - 1]?.title }}
        </button>
        <button
          v-for="x in list.filter((x) => x.parents.includes(current.n))"
          :key="x.n"
          @click="move(x.n)"
        >
          下游 · {{ x.title }}
        </button>
        <details :key="step" v-if="snap">
          <summary @click="raw = !raw">本步脱敏明细</summary>
          <pre v-if="raw">{{
            JSON.stringify(
              {
                节点: current.title,
                状态: current.state,
                耗时: current.ms,
                配置: current.fields,
                输入: current.input,
                输出: current.output,
                候选: rows.map((x) => ({
                  证据: evidenceCode(snap!, x.id),
                  位置: evidenceName(snap!, x.id),
                  通道: x.row.via,
                  得分: x.row.score,
                  取舍: x.row.reason,
                })),
              },
              null,
              2,
            )
          }}</pre>
        </details>
      </section>
    </div>
    <p v-else>当时未采集可显示的执行步骤。</p>
  </div>
</template>
<style scoped>
.trace-work {
  container-type: inline-size;
  overflow-wrap: anywhere;
}
.trace-grid {
  display: grid;
  grid-template-columns: 218px minmax(0, 1fr);
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
}
aside {
  padding: 9px;
  background: #f6f8fc;
  min-width: 0;
  border-right: 1px solid var(--line);
}
nav {
  max-height: 62vh;
  overflow: auto;
  scrollbar-width: thin;
}
button {
  cursor: pointer;
  font: inherit;
  color: var(--accent);
  font-size: 13px;
  padding: 4px 7px;
  border-radius: 6px;
}
button:hover,
.toggle[aria-pressed='true'] {
  background: #e5eeff;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
nav button {
  display: flex;
  width: 100%;
  text-align: left;
  align-items: center;
  gap: 7px;
  color: var(--ink);
  padding: 10px 6px;
}
nav button span {
  font-size: 11px;
  color: var(--secondary);
  font-variant-numeric: tabular-nums;
}
nav button small {
  margin-left: auto;
  font-size: 11px;
}
nav button[aria-current='true'] {
  background: #e1ebff;
  color: #154cac;
}
nav .risk small {
  color: #a23b1c;
}
.inspect {
  padding: 16px;
  min-width: 0;
  max-height: 68vh;
  overflow: auto;
  scrollbar-width: thin;
}
.spread {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
strong {
  font-size: 16px;
}
p,
blockquote {
  margin: 4px 0;
  white-space: pre-wrap;
}
small,
dt {
  color: var(--secondary);
}
.io {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 12px 0;
}
.io > div,
.fragment,
pre,
.notice,
.reason {
  padding: 10px 12px;
  background: #f5f8fc;
  border-radius: 8px;
  margin: 6px 0;
}
.reason {
  background: #fff7eb;
  border-left: 3px solid #d08c33;
}
.io p {
  max-height: 170px;
  overflow: auto;
}
.matrix {
  max-height: 290px;
  overflow: auto;
  border: 1px solid var(--line);
  margin: 8px 0;
  border-radius: 8px;
}
table {
  font-size: 12px;
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
td,
th {
  border-bottom: 1px solid var(--line);
  padding: 5px 3px;
  white-space: nowrap;
}
th {
  background: #f4f7fb;
  position: sticky;
  top: 0;
}
td:first-child {
  white-space: normal;
  min-width: 154px;
  max-width: 300px;
}
td button {
  font-size: 12px;
  color: var(--ink);
  text-align: left;
}
td b {
  color: var(--accent);
  margin-right: 4px;
}
td small {
  display: block;
  padding-left: 7px;
}
.now,
.chosen {
  background: #eaf2ff;
}
dl {
  display: grid;
  grid-template-columns: minmax(70px, auto) minmax(0, 1fr);
  gap: 6px 12px;
  font-size: 13px;
}
dd {
  margin: 0;
}
summary {
  cursor: pointer;
  margin-top: 10px;
}
pre {
  white-space: pre-wrap;
  font-size: 12px;
}
@container (max-width:730px) {
  .trace-grid,
  .io {
    grid-template-columns: minmax(0, 1fr);
  }
  nav {
    display: flex;
    overflow-x: auto;
  }
  nav button {
    flex: none;
    width: auto;
    white-space: nowrap;
  }
  .inspect {
    max-height: none;
    padding: 10px;
  }
  .matrix {
    max-height: 340px;
  }
  th:first-child,
  td:first-child {
    position: sticky;
    left: 0;
    z-index: 1;
    background: #fff;
    max-width: 145px;
    min-width: 119px;
  }
  th:first-child {
    z-index: 2;
    background: #f4f7fb;
  }
}
</style>
