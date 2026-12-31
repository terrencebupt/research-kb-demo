<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useInstall } from './features/knowledge/useInstall'
import { useSession } from './application/session'
import { roles, type Role } from './domain/model'
import AppShell from './app/AppShell.vue'
const DemoShell = defineAsyncComponent(() => import('./DemoShell.vue'))
const session = useSession(),
  router = useRouter()
const selected = ref<Role>(session.role)
watch(
  () => session.role,
  (role) => (selected.value = role),
)
async function enter() {
  const intended = selected.value
  await session.choose(intended)
  if (session.role !== intended || session.data?.context.role !== intended) return
  if (!session.data.active) await session.act({ kind: 'login' })
  if (session.data?.active) await router.replace('/home')
}
const { job, install } = useInstall()
watch(
  () => {
    const path = router.currentRoute.value.path
    const task = job.value
    // Visiting an unrelated document or flow must never start a six-file import.
    if (
      !task ||
      !(
        path === '/home' ||
        path === '/knowledge' ||
        (task.library && path.startsWith('/knowledge/' + task.library + '/'))
      )
    )
      return
    return session.data?.context.epoch + '-' + session.data?.context.session
  },
  (key, _, onCleanup) => {
    if (!key) return
    const frame = requestAnimationFrame(() => {
      if (job.value?.files.some((p) => !p.item && !p.error)) void install()
    })
    onCleanup(() => cancelAnimationFrame(frame))
  },
  { immediate: true },
)
void session.refresh()
</script>
<template>
  <DemoShell v-if="$route.meta.lab" />
  <template v-else>
    <div v-if="!session.data" class="center-page">
      <p>{{ session.error ? '本地数据无法打开' : '正在打开本地数据…' }}</p>
      <button v-if="session.error" class="action" @click="session.refresh()">重试</button>
    </div>
    <div v-else-if="!session.data.active" class="center-page">
      <form class="login stack" @submit.prevent="enter">
        <img src="/mark.svg" width="40" alt="" />
        <h1>选择演示身份</h1>
        <p>{{ session.data.enabled ? '当前会话已退出' : '账号已禁用，请选择其他身份' }}</p>
        <select v-model="selected" aria-label="演示身份">
          <option v-for="(label, id) in roles" :key="id" :value="id">{{ label }}</option>
        </select>
        <button class="action solid">进入知识管理平台</button>
      </form>
    </div>
    <AppShell
      v-else
      :class="{ masked: session.blocked }"
      :key="
        session.data.context.epoch +
        session.role +
        session.data.context.session +
        '-' +
        ($route.meta.layout === 'admin'
          ? session.data?.rights.join(',')
          : session.data.authRevision)
      "
    />
    <div v-if="session.notice" class="feedback" :role="session.error ? 'alert' : 'status'">
      {{ session.notice
      }}<button class="icon-btn" aria-label="关闭提示" @click="session.notice = ''">×</button>
    </div>
  </template>
</template>
