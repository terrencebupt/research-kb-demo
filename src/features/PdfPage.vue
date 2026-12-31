<script setup lang="ts">
import { assetPath } from '../infra/paths'
import { ref, computed, onUnmounted, watch, nextTick } from 'vue'
import { type PDFDocumentLoadingTask, type RenderTask } from 'pdfjs-dist'
import { workerURL, openPdf } from '../infra/pdf'
import { ChevronLeft, ChevronRight, Quote, FileText } from 'lucide-vue-next'
import { useSession } from '../application/session'

import { pageLines } from '../domain/paperExtraction'
import { chunkBox } from '../domain/paperPosition'
import { focusBox } from '../domain/paperEvidence'
import type { Rect } from '../domain/paper'
import { LocateFixed, ZoomIn, ZoomOut } from 'lucide-vue-next'

const props = defineProps<{
  sampleUrl?: string
  source?: Blob
  embedded?: boolean
  evidence?: boolean
  preview?: boolean
  initial?: number
  focus?: import('../domain/paper').Anchor
}>()
const pages = ref(12)
const emit = defineEmits<{ ready: [] }>()
const s = useSession()
const version = ref('v1'),
  page = ref(props.initial ?? 1),
  limited = ref(!!props.preview),
  canvas = ref<HTMLCanvasElement>()
const limit = computed(() => (limited.value ? Math.min(10, pages.value) : pages.value))
const state = ref(''),
  text = ref(''),
  retry = ref(0)
let task: PDFDocumentLoadingTask | undefined,
  render: RenderTask | undefined,
  loadedKey = '',
  generation = 0
const available = computed(() => s.role !== 'c')
watch(
  () => props.focus,
  (target) => {
    if (target) page.value = target.page
  },
)
const zoom = ref(1)
const box = ref<Rect>()
const focusLine = ref<number>()
async function centerEvidence() {
  if (!props.evidence || !props.focus) return
  if (page.value !== props.focus.page) {
    page.value = props.focus.page
    return
  }
  await nextTick()
  const el = canvas.value
  const pane = el?.closest('.page-scroll')
  if (!el || !pane || state.value !== '就绪') return
  const bounds = el.getBoundingClientRect(),
    outer = pane.getBoundingClientRect()
  const coords = box.value
  pane.scrollTop +=
    bounds.top -
    outer.top +
    bounds.height * (coords ? (coords[1] + coords[3]) / 2 : 0) -
    pane.clientHeight * 0.5
  pane.scrollLeft +=
    bounds.left -
    outer.left +
    bounds.width * (coords ? (coords[0] + coords[2]) / 2 : 0) -
    pane.clientWidth / 2
}
watch(zoom, centerEvidence)
function previewImport() {
  limited.value = true
  page.value = Math.min(page.value, 10)
}
function locate() {
  limited.value = false
  version.value = 'v1'
  page.value = 12
}
watch(
  [version, page, limited, retry, available, () => props.focus],
  async () => {
    const seq = ++generation
    state.value = '加载中'
    text.value = ''
    box.value = undefined
    focusLine.value = undefined
    render?.cancel()
    const key = version.value + '-' + retry.value
    if (!available.value || key !== loadedKey) {
      const last = task
      task = undefined
      if (last) await last.destroy().catch(() => {})
    }
    if (!available.value || seq !== generation) return
    try {
      if (!task) {
        // 首次缺失脚本时不要进入 PDF.js 会缓存失败结果的降级路径。
        const check = await fetch(workerURL, { method: 'HEAD', cache: 'no-store' })
        if (seq !== generation) return
        if (!check.ok || !check.headers.get('content-type')?.includes('javascript'))
          throw Error('Worker unavailable')
        loadedKey = key
        const data = await props.source?.arrayBuffer()
        if (seq !== generation) return
        task = openPdf(
          data
            ? { data }
            : { url: assetPath(props.sampleUrl ?? '/samples/X-' + version.value + '.pdf') },
        )
      }
      const doc = await task.promise
      if (seq !== generation) return
      pages.value = doc.numPages
      if (props.focus && props.focus.page > pages.value) throw Error('Invalid page')
      if (page.value > limit.value) {
        page.value = limit.value
        return
      }
      const current = await doc.getPage(page.value)
      if (seq !== generation) return
      const normal = current.getViewport({ scale: 1 })
      const viewport = current.getViewport({
        scale: props.evidence
          ? Math.min(2.5, 2100 / Math.max(normal.width, normal.height, 1))
          : 1.6,
      })
      const buffer = document.createElement('canvas')
      buffer.width = viewport.width
      buffer.height = viewport.height
      render = current.render({ canvas: buffer, viewport })
      await render.promise
      const content = await current.getTextContent()
      if (seq !== generation || !canvas.value) return
      const visible = canvas.value
      visible.width = buffer.width
      visible.height = buffer.height
      const ctx = visible.getContext('2d')!
      ctx.drawImage(buffer, 0, 0)
      const target = props.focus
      if (target && target.page === page.value) {
        const lines = pageLines(page.value, content.items, normal).lines
        box.value = target.chunk ? chunkBox(target, lines) : focusBox(target, lines)
        if (box.value && !target.chunk)
          focusLine.value = lines.findIndex((line) => line.start === target.start) + 1
        const [x1, y1, x2, y2] = box.value ?? [0, 0, 0, 0]
        if (box.value) {
          ctx.fillStyle = 'rgba(255,200,35,0.36)'
          ctx.fillRect(
            x1 * visible.width - 2,
            y1 * visible.height - 1,
            (x2 - x1) * visible.width + 4,
            (y2 - y1) * visible.height + 3,
          )
        }
        const pane = visible.closest('.pane')
        if (pane && !props.evidence)
          requestAnimationFrame(() => {
            if (seq !== generation) return
            const bounds = visible.getBoundingClientRect()
            pane.scrollTop +=
              bounds.top -
              pane.getBoundingClientRect().top +
              bounds.height * y1 -
              pane.clientHeight * 0.35
          })
      }
      text.value = content.items.map((x) => ('str' in x ? x.str : '')).join(' ')
      state.value = '就绪'
      if (props.evidence) {
        if (page.value === props.focus?.page) void centerEvidence()
        else visible.closest('.page-scroll')?.scrollTo(0, 0)
      }
      emit('ready')
    } catch {
      if (seq === generation) state.value = '文档资源加载失败'
    }
  },
  { immediate: true },
)
onUnmounted(() => {
  generation++
  render?.cancel()
  void task?.destroy().catch(() => {})
})
</script>
<template>
  <div v-if="!embedded" class="heading">
    <div>
      <h1>文档预览</h1>
      <p>差旅制度库　/　文件 X</p>
    </div>
    <div v-if="available" class="row">
      <button :class="{ primary: limited }" @click="previewImport">导入预览</button
      ><button :class="{ primary: !limited }" @click="limited = false">完整阅读</button>
    </div>
  </div>
  <div v-if="available" :class="[embedded ? 'embedded' : 'grid pdf', { verifying: evidence }]">
    <section class="paper" :class="{ verification: evidence }">
      <div v-if="!embedded" class="bar">
        <FileText />出差样例甲.pdf<span class="spacer"></span
        ><button aria-label="上一页" :disabled="page === 1" @click="page--"><ChevronLeft /></button
        ><span>{{ page }} / {{ limit }}</span
        ><button aria-label="下一页" :disabled="page === limit" @click="page++">
          <ChevronRight />
        </button>
      </div>
      <div v-if="embedded && sampleUrl !== '/samples/D02.pdf' && limit > 1" class="fields pdfnav">
        <button class="icon-btn" aria-label="上一页" :disabled="page <= 1" @click="page--">
          <ChevronLeft />
        </button>
        <select class="field" aria-label="选择页码" v-model="page">
          <option v-for="n in limit" :key="n" :value="n">{{ n }}</option>
        </select>
        <span>/ {{ limit }} 页</span
        ><button class="icon-btn" aria-label="下一页" :disabled="page >= limit" @click="page++">
          <ChevronRight />
        </button>
      </div>
      <div v-if="evidence" class="zoom">
        <button @click="centerEvidence" :disabled="state !== '就绪'">
          <LocateFixed :size="14" /> 回到引文
        </button>
        <button class="icon-btn" aria-label="缩小原文" :disabled="zoom <= 1" @click="zoom -= 0.5">
          <ZoomOut :size="15" />
        </button>
        {{ zoom * 100 }}%
        <button class="icon-btn" aria-label="放大原文" :disabled="zoom >= 3" @click="zoom += 0.5">
          <ZoomIn :size="15" />
        </button>
      </div>
      <div v-if="state !== '就绪'" class="empty">
        <p>{{ state }}</p>
        <button v-if="state !== '加载中'" @click="retry++">重试</button>
      </div>
      <div v-if="(evidence || focus) && state === '就绪'" class="position" role="status">
        {{
          box
            ? focus?.chunk
              ? '已高亮切片起始行'
              : '已高亮引文所在行'
            : page === focus?.page
              ? '原文行无法核对，仅显示所引页，未高亮'
              : '正在浏览其他页'
        }}
        · 第 {{ page }} 页<template v-if="evidence && focusLine && box">
          · 页内第 {{ focusLine }} 行</template
        >
      </div>
      <div :class="evidence ? 'page-scroll' : 'plain-page'">
        <canvas
          v-show="state === '就绪'"
          ref="canvas"
          :aria-label="text"
          :style="evidence ? { width: zoom * 100 + '%' } : undefined"
        ></canvas>
      </div>
    </section>
    <div v-if="!embedded" class="stack">
      <section>
        <div class="sectionTop">
          <h2>文档版本</h2>
          <select v-model="version" aria-label="切换版本">
            <option>v1</option>
            <option>v2</option>
          </select>
        </div>
        <div class="pages">
          <button v-for="n in limit" :key="n" :class="{ primary: n === page }" @click="page = n">
            {{ n }}
          </button>
        </div>
        <p>{{ limited ? '仅展示导入前 10 页' : '完整文档共 12 页' }}</p>
      </section>
      <section>
        <h2><Quote />引用定位</h2>
        <p>本次归档要交什么？</p>
        <button class="link" @click="locate">查看 v1 第 12 页末片 →</button>
      </section>
    </div>
  </div>
  <section v-else>资料暂不可访问</section>
</template>
<style scoped>
.embedded {
  background: #f3f4f7;
  min-height: 100%;
  padding-bottom: 14px;
}
.pdfnav {
  position: sticky;
  top: 0;
  justify-content: center;
  background: white;
  border-bottom: 1px solid var(--line);
  padding: 5px;
  font-size: 13px;
}
.pdfnav .field {
  width: auto;
  height: 30px;
}
.embedded canvas {
  display: block;
  width: min(94%, 760px);
  margin: 12px auto;
  box-shadow: 0 1px 6px #26335424;
}
.empty {
  text-align: center;
  padding: 24px;
}

.plain-page {
  display: contents;
}
.verifying,
.verification {
  height: 100%;
  min-height: 0;
  padding: 0;
}
.verification {
  display: flex;
  flex-direction: column;
}
.page-scroll {
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
}
.verification .pdfnav,
.zoom,
.position {
  background: white;
  position: static;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
}
.verification .pdfnav {
  height: 42px;
}
.zoom {
  height: 34px;
}
.zoom button:first-child {
  color: var(--kb-accent);
}
.position {
  color: #80550b;
  background: #fff7db;
  padding: 3px;
}
.verification canvas {
  margin: 0 auto;
}
</style>
