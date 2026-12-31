<script setup lang="ts">
import { appPath, assetPath, isPages } from '../../infra/paths'
import { computed, defineAsyncComponent, shallowRef, ref, onBeforeUnmount, onMounted } from 'vue'
import { ArrowUpRight, FileCheck2, FileUp } from 'lucide-vue-next'
import { useSession } from '../../application/session'
import { readVersion } from '../../application/service'
import { sourcePath, presetId } from '../../domain/paperSources'
import type { Edition } from '../../domain/paperLinks'
import type { Claim } from '../../domain/paperQA'
import { checkRecord, checkOriginal, evidenceRow } from '../../domain/paperEvidence'
const PdfPage = defineAsyncComponent(() => import('../PdfPage.vue'))
const props = defineProps<{
  edition: Edition
  claim: Claim
  revision: number
  library?: string
  answerId?: string
}>()
const session = useSession()
const row = computed(() => evidenceRow(props.edition, props.claim, props.revision))
const x = props.claim.source
const original = row.value
  ? sourcePath(
      props.library || presetId,
      props.edition.id,
      props.edition.n,
      x.page,
      row.value.start,
      props.edition.extractionId,
    )
  : ''
const valid =
  !!original && !!row.value && x.library === (props.library || presetId) && x.path === original
const pdf = shallowRef<Blob>()
const error = ref('')
const abort = new AbortController()
let ticket = 0
async function locate(file?: File) {
  const run = ++ticket
  if (!valid || !row.value || !session.data) return
  error.value = ''
  pdf.value = undefined
  try {
    let blob: Blob
    if (props.library) {
      const proof =
        x.paperApp && props.answerId
          ? { app: x.paperApp, answer: props.answerId, path: x.path }
          : undefined
      if (x.paperArchive && !proof) throw Error('原回答标识缺失，已停止定位。')
      const data = await readVersion(session.data.context, props.library, x.item, x.v, false, proof)
      checkRecord(props.edition, row.value, data.paper)
      if (!data.blob) throw Error('此版本的文件暂不可用。')
      blob = data.blob
    } else if (file) blob = file
    else {
      const response = await fetch(
        assetPath('/paper-originals/' + props.edition.fingerprint + '.pdf'),
        {
          signal: abort.signal,
        },
      )
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf'))
        throw Error('本机未提供这份原件。可打开出版方 PDF，或选择下载的原件核对并高亮。')
      blob = await response.blob()
    }
    await checkOriginal(blob, props.edition.fingerprint)
    if (run === ticket && !abort.signal.aborted) pdf.value = blob
  } catch (e) {
    if (run === ticket && !abort.signal.aborted)
      error.value = (e as Error).message || '原件读取失败。'
  }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void locate(file)
  input.value = ''
}
onMounted(() => locate())
onBeforeUnmount(() => abort.abort())
</script>
<template>
  <div v-if="!valid" role="alert">引用目标与证据记录不符，已停止跳转。请重新提问。</div>
  <template v-else>
    <div class="jump">
      <span v-if="pdf"><FileCheck2 :size="15" /> 版本指纹匹配</span>
      <a
        v-if="isPages && !library"
        :href="assetPath('/pdf-credits.html')"
        target="_blank"
        rel="noreferrer"
        >来源与许可</a
      >
      <a
        v-if="!library || pdf"
        :href="
          appPath(
            library && edition.fingerprint
              ? original + '&fingerprint=' + edition.fingerprint
              : original,
          )
        "
        target="_blank"
        rel="noreferrer"
        >{{ library ? '库内核验原文' : '打开原始 PDF' }}<ArrowUpRight :size="14"
      /></a>
    </div>
    <blockquote v-if="pdf">{{ x.quote }}</blockquote>
    <div v-if="pdf" class="pane pdfbox">
      <PdfPage :source="pdf" embedded evidence :focus="row" :initial="x.page" />
    </div>
    <div v-else-if="error" class="unavailable">
      <p role="status">{{ error }}</p>
      <template v-if="!library">
        <label class="action"
          ><FileUp :size="14" />选择本地 PDF<input
            type="file"
            accept=".pdf,application/pdf"
            @change="choose"
        /></label>
        <span>只在浏览器内核对，不上传或入库。</span>
      </template>
      <button v-else class="action" @click="locate()">重试</button>
    </div>
    <div v-else role="status">正在核对文件版本与原文位置…</div>
  </template>
</template>
<style scoped>
.jump {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  margin: 12px 0;
}
.jump span {
  color: #176a4a;
}
a {
  color: var(--kb-accent);
  margin-left: auto;
}
.pdfbox {
  height: clamp(315px, 52dvh, 720px);
  overflow: auto;
  overscroll-behavior: contain;
  position: relative;
}
.unavailable {
  background: var(--soft);
  padding: 12px;
  border-radius: 10px;
  font-size: 13px;
}
.unavailable span {
  display: block;
  font-size: 12px;
  margin-top: 6px;
}
label,
button {
  margin-top: 10px;
  position: relative;
  cursor: pointer;
}
input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
  width: 100%;
}
label:focus-within {
  outline: 2px solid var(--focus);
}
</style>
