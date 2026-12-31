<script setup lang="ts">
import { defineAsyncComponent, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useLibrary } from './library'
import LibraryHome from './LibraryHome.vue'
import FolderPage from './FolderPage.vue'
import BasicSettings from './BasicSettings.vue'
import AccessEditor from './AccessEditor.vue'
import { useRouter } from 'vue-router'
import { available } from '../../domain/knowledge'
const router = useRouter()
const Health = defineAsyncComponent(() => import('../governance/Health.vue'))
const Analysis = defineAsyncComponent(() => import('../governance/Analysis.vue'))
const TablePage = defineAsyncComponent(() => import('./TablePage.vue'))
const ConnectionPage = defineAsyncComponent(() => import('./ConnectionPage.vue'))
const AnalyzePage = defineAsyncComponent(() => import('./AnalyzePage.vue'))
const MapPage = defineAsyncComponent(() => import('./MapPage.vue'))
import OnlineEditor from './OnlineEditor.vue'
const Directory = defineAsyncComponent(() => import('../DirectoryPage.vue'))
const Article = defineAsyncComponent(() => import('../ArticlePage.vue'))
const Reader = defineAsyncComponent(() => import('./DocumentPage.vue'))
const Api = defineAsyncComponent(() => import('./ApiPage.vue'))
const Debug = defineAsyncComponent(() => import('./DebugPage.vue'))
const { library: lib, item, s } = useLibrary()
const route = useRoute()
onMounted(() => {
  // Old links retain their exact target. Never select another visible paper on a miss.
  if (lib.value?.research && route.path.endsWith('/papers')) {
    const { item, other, v, ...location } = route.query
    const root = '/knowledge/' + lib.value.id
    if (item === undefined && !Object.keys(route.query).length)
      void router.replace(root + '/0/folder')
    else {
      const doc = lib.value.items.find(
        (i) => i.id === item && available(lib.value!, i) && i.kind === 'file',
      )
      const ver = doc?.versions?.find((x) => x.n === (v === undefined ? doc.published : Number(v)))
      if (
        doc &&
        ver?.paperIndex &&
        (other === undefined || typeof other === 'string') &&
        (v === undefined || typeof v === 'string') &&
        Object.keys(location).every((k) =>
          ['anchor', 'extraction', 'page', 'fingerprint'].includes(k),
        )
      )
        void router.replace({
          path: root + '/' + doc.id + '/preview',
          query: { ...location, v: ver.n, relations: '1', other },
        })
    }
    return
  }
  if (lib.value && /\/(db-home|home)$/.test(route.path))
    void s.visit(lib.value.id, '', route.query.assetSample === '1')
})
</script>
<template>
  <div
    class="document-watermark"
    v-if="route.path.endsWith('/preview') && s.data?.office.overlay"
    aria-hidden="true"
  >
    <span v-for="i in 9" :key="i">{{ s.data.office.overlay }}</span>
  </div>
  <template v-if="!lib"><Article v-if="route.params.item" /><Directory v-else /></template>
  <div v-else class="kb">
    <div v-if="lib.research && route.path.endsWith('/papers')" class="inner" role="status">
      所选稿件或文件修订不可访问，请核对链接和权限。
    </div>
    <Health v-else-if="route.path.includes('/health')" :library="lib" />
    <Analysis v-else-if="route.path.includes('/analysis/')" :library="lib" />
    <ConnectionPage
      v-else-if="lib.type === '数据库直连' && /\/(db-home|home)$/.test(route.path)"
      :library="lib"
    />
    <AnalyzePage v-else-if="route.path.endsWith('/analyze') && lib.config" :library="lib" />
    <MapPage v-else-if="route.path.endsWith('/map-index')" :library="lib" />
    <TablePage v-else-if="item?.table" :library="lib" :item="item" />
    <OnlineEditor
      v-else-if="item?.online && !item.versions?.length"
      :library="lib"
      :item="item"
      :parent="item.parent"
      @close="$router.push('/knowledge/' + lib.id + '/' + item.parent + '/folder')"
    />
    <LibraryHome v-else-if="route.path.endsWith('/home')" :library="lib" />
    <FolderPage v-else-if="route.params.folder || route.path.endsWith('/recycle')" :library="lib" />
    <AccessEditor v-else-if="route.path.endsWith('/permission')" class="inner" :library="lib" />
    <BasicSettings v-else-if="route.path.endsWith('/setting')" :library="lib" />
    <Reader v-else-if="item" :item="item" :library="lib" />
    <Api v-else-if="route.path.endsWith('/open-api')" :library="lib" />
    <Debug v-else-if="route.path.endsWith('/debug')" :library="lib" />
    <Directory v-else />
  </div>
</template>
<style scoped>
.document-watermark {
  position: fixed;
  inset: 8% 2% 0 15%;
  pointer-events: none;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  place-items: center;
  overflow: hidden;
  z-index: 3;
  color: #455b8226;
  font-size: 17px;
  user-select: none;
}
.document-watermark span {
  transform: rotate(-23deg);
  max-width: 80%;
  overflow-wrap: anywhere;
  max-height: 5em;
  overflow: hidden;
}
</style>
