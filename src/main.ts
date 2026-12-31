import { isPages } from './infra/paths'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import App from './App.vue'
import { legacyEvaluation } from './app/evaluationRoutes'
import { routes } from './app/routes'
import './ui/system.css'
import './style.css'

const router = createRouter({
  history: isPages ? createWebHashHistory(import.meta.env.BASE_URL) : createWebHistory(),
  routes,
})
// beforeEnter is not invoked on a query-only navigation to the same record.
router.beforeEach((to, from) => {
  if (
    to.matched[0] &&
    to.matched[0] === from.matched[0] &&
    to.matched[0].beforeEnter === legacyEvaluation
  )
    return legacyEvaluation(to)
})
router.afterEach((to, _, failure) => {
  if (failure) return
  if (!history.state.aisEntry)
    history.replaceState({ ...history.state, aisEntry: crypto.randomUUID() }, '')
  document.title = String(to.meta.title ?? to.name ?? '首页') + ' · 知识管理平台'
})
const app = createApp(App).use(createPinia()).use(router)
void router.isReady().then(() => app.mount('#app'))
