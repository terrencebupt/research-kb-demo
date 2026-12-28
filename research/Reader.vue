<script setup>
import { computed, ref, onMounted, watch } from 'vue'
import {
  X,
  ExternalLink,
  FileSearch,
  ArrowLeftRight,
  BookOpen,
  ChevronRight,
  MapPin,
} from 'lucide-vue-next'
import { papers, evidence, sourceFor, link, facts } from './data.mjs'
const props = defineProps({ id: String })
const emit = defineEmits(['close', 'read'])
const e = computed(() => evidence[props.id]),
  s = computed(() => sourceFor(props.id)),
  p = computed(() => papers[props.id[0]]),
  matches = computed(() => Object.values(facts).filter((f) => f.id === props.id))
const modal = ref()
onMounted(() => modal.value.showModal())
watch(
  () => props.id,
  () => (modal.value.querySelector('.readerBody').scrollTop = 0),
)
</script>
<template>
  <dialog
    aria-label="原文引用核验"
    class="reader"
    ref="modal"
    @cancel.prevent="emit('close')"
    @click.self="
      (ev) => {
        if (ev.clientX < modal.getBoundingClientRect().left) emit('close')
      }
    "
  >
    <div class="readerwrap">
      <div class="readerhead line">
        <FileSearch :size="19" />
        <h2>原文引用核验</h2>
        <span class="grow"></span
        ><button class="icon-btn" @click="emit('close')" aria-label="关闭核验"><X /></button>
      </div>
      <div class="readerBody">
        <div class="line">
          <span class="tag">{{ s.name }}</span><span v-if="s.withdrawn" class="red"
            >已撤回 · 仅供追溯</span
          ><small>{{ s.venue }} · {{ s.date }}</small>
        </div>
        <h3 class="readerTitle">{{ s.title }}</h3>
        <div class="doi">DOI {{ s.doi }}</div>
        <div class="redbox" v-if="s.withdrawn">
          该预印本已撤回。<button @click="emit('read', 'B3')">查看作者声明 ›</button>
        </div>
        <div class="line loc">
          <MapPin :size="16" /><b>{{ e.loc }}</b
          >{{ e.detail }}
        </div>
        <div class="extract">
          <div class="extractTitle">
            {{ e.rows ? '原表数据 · 按关键列重排' : '英文原文节选' }}<span>{{ id }}</span>
          </div>
          <div v-if="e.rows">
            <h3>{{ id === 'A1' ? '28-day mortality' : 'Study outcomes' }}</h3>
            <table class="science">
              <thead>
                <tr>
                  <th v-for="c of e.cols" :key="c">{{ c }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) of e.rows" :key="i" :class="{ marked: e.highlight === i }">
                  <td v-for="(v, j) of r" :key="j">{{ v }}</td>
                </tr>
              </tbody>
            </table>
            <small>{{
              id === 'A1'
                ? 'Four drugs 为四药联合组，aRD 为调整后风险差。'
                : 'AP extract 为穿心莲提取物组，CRP 行为第 5 天高于 10 mg/L 的人数。'
            }}</small>
          </div>
          <blockquote v-else>
            … {{ e.quote }} … <mark>{{ e.excerpt }}</mark> …
          </blockquote>
        </div>
        <h3 class="minihead">这处证据支持的内容</h3>
        <p class="explain" v-for="m in matches" :key="m.measure">{{ m.text }}</p>
        <button class="switchline" @click="emit('read', e.other)">
          <ArrowLeftRight :size="15" />对照{{ sourceFor(e.other).name }} · {{ evidence[e.other].loc
          }}<span class="grow"></span><ChevronRight :size="15" />
        </button>
        <h3 class="minihead">本研究的其他证据</h3>
        <button
          v-for="k in p.versions.filter((k) => k !== id && k !== e.other)"
          :key="k"
          class="other line"
          @click="emit('read', k)"
        >
          <BookOpen :size="15" />{{ sourceFor(k).name }} · {{ evidence[k].label
          }}<span class="grow"></span><ChevronRight :size="15" />
        </button>
      </div>
      <footer>
        <small
          >若未自动定位，请查找 {{ e.loc }}
          {{ id === 'A2' ? '或 HR 0.53' : id === 'A3' ? '或 absolute effect' : '' }}</small
        ><a class="action solid" :href="link(id)" target="_blank" rel="noopener noreferrer"
          >打开原文<ExternalLink
        /></a>
      </footer>
    </div>
  </dialog>
</template>
