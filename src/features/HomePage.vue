<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { LibraryBig, ArrowRight, BookOpen, Bot, ChevronRight } from 'lucide-vue-next'
import { presetName, presetAgentId } from '../domain/paperSources'
import { center } from '../app/evaluationRoutes'
import { calendar, profile, canEnter } from '../app/navigation'
import { useInstall } from './knowledge/useInstall'
import { useSession } from '../application/session'
import StatePanel from '../ui/StatePanel.vue'
import { usePersonal } from './personal/usePersonal'
const { t, en } = usePersonal()
const session = useSession(),
  now = ref(new Date())
const allowed = (menu: string) =>
  !!session.data &&
  canEnter(session.role, menu, session.data.rights, !!session.data.evaluation.sources.length)
const libraries = computed(() =>
  allowed('/knowledge')
    ? session
        .data!.knowledge.libraries.filter(
          (l) => !l.personal && l.state === '使用中' && l.level >= 2,
        )
        .sort(
          (a, b) =>
            Number(!!b.research) - Number(!!a.research) || Number(b.followed) - Number(a.followed),
        )
        .slice(0, 6)
    : [],
)
const apps = computed(() =>
  allowed('/agent')
    ? session
        .data!.agents.filter(
          (a) =>
            a.id !== presetAgentId &&
            a.display &&
            a.kind === '对话' &&
            (!a.paperBinding || a.researchLibraries.length),
        )
        .slice(0, 4)
    : [],
)
const { job, library, folder, ask, label, failure, install, running } = useInstall()
const demo = computed(
  () => !!job.value || (allowed('/agent') && session.data!.evaluation.preset !== 'none'),
)
const message = computed(() =>
  en.value
    ? {
        hello: 'Hello, ' + (session.data?.displayName ?? profile[session.role].name),
        date: now.value.toLocaleDateString('en-US', {
          dateStyle: 'full',
          timeZone: 'Asia/Shanghai',
        }),
      }
    : calendar(now.value, session.data?.displayName ?? profile[session.role].name),
)
let tick: number
function update() {
  now.value = new Date()
  window.clearTimeout(tick)
  tick = window.setTimeout(update, 60000 - (now.value.getTime() % 60000))
}
onMounted(() => {
  update()
  document.addEventListener('visibilitychange', update)
})
onUnmounted(() => {
  window.clearTimeout(tick)
  document.removeEventListener('visibilitychange', update)
})
</script>
<template>
  <div class="portal-home">
    <header>
      <div class="quick">
        <RouterLink
          v-if="session.role === 'a' && allowed('/knowledge')"
          class="text-action"
          to="/knowledge/create?template=research"
          >{{ t('从空库上传', 'Start with an empty library') }}</RouterLink
        >
        <RouterLink v-if="allowed('/workbench')" class="action" to="/workbench"
          >{{ t('查看工作台', 'My workbench') }} <ArrowRight :size="15"
        /></RouterLink>
      </div>
      <h1 :title="message.hello">{{ message.hello }}</h1>
      <p>{{ t('今天也辛苦了', 'Welcome back') }} · {{ message.date }}</p>
    </header>
    <div class="home-banner" :class="{ featured: demo }">
      <div class="feature" v-if="demo">
        <span class="symbol"><LibraryBig :size="32" :stroke-width="1.6" /></span>
        <div class="intro">
          <span class="caption">{{
            job
              ? t(
                  '科研论文 · ' + label,
                  'Research · ' + job.ready + ' / ' + job.files.length + ' published',
                )
              : t('历史案例 · 公开摘录', 'Research · Public excerpts')
          }}</span>
          <strong>{{ library?.name || t(presetName, 'Public research collection') }}</strong>
          <p>
            {{
              t(
                '对照预印本与正式版，核验结论变化和原文出处。',
                'Compare preprints with published results and check the evidence.',
              )
            }}
          </p>
        </div>
        <div class="links">
          <RouterLink class="action" v-if="job" :to="folder">{{
            t('查看论文', 'View papers')
          }}</RouterLink>
          <RouterLink
            class="action"
            v-else-if="allowed('/knowledge') && session.data?.evaluation.presetEvidence"
            to="/knowledge/research"
            >{{ t('查看公开案例', 'Browse cases') }}</RouterLink
          >
          <button
            v-if="job && failure"
            class="action"
            :disabled="!!running"
            :title="failure"
            @click="install()"
          >
            继续导入
          </button>
          <RouterLink
            v-else-if="allowed('/agent') && (!job || (library && job.ready))"
            class="action primary"
            :to="job ? ask : '/agent/' + presetAgentId + '/chat'"
            >{{ t('前往问答', 'Ask a question') }} <ArrowRight :size="15"
          /></RouterLink>
        </div>
      </div>
      <StatePanel v-else :text="t('暂无 Banner', 'No banners')" image="/banner.svg" />
    </div>
    <h2>
      {{ t('推荐知识库', 'Recommended knowledge bases') }}
      <RouterLink v-if="allowed('/knowledge')" class="text-action" to="/knowledge"
        >{{ t('全部知识库', 'All libraries') }}<ChevronRight :size="15"
      /></RouterLink>
    </h2>
    <div class="tiles" v-if="libraries.length">
      <RouterLink
        class="tile"
        v-for="l in libraries"
        :key="l.id"
        :to="'/knowledge/' + encodeURIComponent(l.id) + (l.research ? '/0/folder' : '/home')"
      >
        <BookOpen :size="19" />
        <div>
          <strong>{{ l.name }}</strong>
          <p>
            {{ l.type }} ·
            {{
              l.level >= 5
                ? t('可管理', 'Manage')
                : l.level >= 4
                  ? t('可编辑', 'Edit')
                  : t('可阅读', 'Read')
            }}
          </p>
        </div>
        <ChevronRight :size="15" />
      </RouterLink>
    </div>
    <StatePanel v-else :text="t('暂无推荐知识', 'No recommendations')" image="/books.svg" />
    <template v-if="apps.length || allowed(center)">
      <div class="subtitle">
        {{ t('常用应用', 'Applications') }}
        <RouterLink v-if="allowed('/agent')" class="text-action" to="/agent"
          >{{ t('全部智能体', 'All agents') }}<ChevronRight :size="15"
        /></RouterLink>
      </div>
      <div class="tiles">
        <RouterLink
          class="tile"
          v-for="a in apps"
          :key="a.id"
          :to="'/agent/' + encodeURIComponent(a.id) + '/chat'"
        >
          <Bot :size="20" /><strong>{{ a.display?.name }}</strong
          ><ChevronRight :size="15" />
        </RouterLink>
        <RouterLink
          v-if="allowed(center)"
          class="tile"
          :to="{ path: center, query: { from: 'home' } }"
        >
          <LibraryBig :size="19" /><strong>{{ t('进入评测中心', 'Open evaluation center') }}</strong
          ><ChevronRight :size="15" />
        </RouterLink>
      </div>
    </template>
    <footer class="caption" v-if="session.data?.settings.brand.copyright">
      {{ session.data.settings.brand.copyright }}
    </footer>
  </div>
</template>
<style scoped>
.portal-home {
  padding: 0 var(--gutter);
}
header {
  height: 80px;
  padding-top: 12px;
}
h1 {
  font-size: 15px;
  line-height: 22.5px;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
p {
  font: var(--caption);
  color: var(--muted);
  margin-top: 2px;
}
.home-banner {
  display: grid;
  place-items: center;
  background: var(--subtle);
  border-radius: var(--radius-lg);
  aspect-ratio: 5;
  max-height: 320px;
  width: 100%;
}
h2,
.subtitle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 16px;
  font-weight: 500;
  line-height: 24px;
  margin: 34px 0 18px;
}
.portal-home {
  padding-bottom: var(--gutter);
  container-type: inline-size;
}
.quick,
.feature,
.links,
.tile,
.text-action {
  display: flex;
  align-items: center;
  gap: 12px;
}
.quick {
  float: right;
}
.text-action {
  gap: 2px;
  font: var(--caption);
  color: var(--accent);
}
.featured {
  background: linear-gradient(110deg, #edf3ff, #f7f9ff);
  border: 1px solid #e2e9fa;
}
.feature {
  padding: 0 clamp(18px, 3cqw, 48px);
  width: 100%;
  gap: 20px;
}
.symbol {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  flex: none;
  background: var(--paper);
  color: var(--accent);
  border-radius: 16px;
}
.intro strong {
  display: block;
  font-size: 21px;
  line-height: 1.5;
  margin: 4px 0;
}
.intro .caption {
  color: var(--accent);
}
.links {
  margin-left: auto;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 8px;
}
.links .primary {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(268px, 100%), 1fr));
  gap: 14px;
}
.tile {
  border: 1px solid var(--line);
  padding: 18px;
  border-radius: var(--row-radius);
  color: var(--ink);
  overflow-wrap: anywhere;
}
.tile svg {
  flex: none;
  color: var(--accent);
}
.tile svg:last-child {
  margin-left: auto;
  color: var(--muted);
}
.tile:hover {
  background: var(--aside);
  border-color: var(--focus);
}
footer {
  margin-top: 28px;
}
@container (max-width:820px) {
  .featured {
    aspect-ratio: auto;
    max-height: none;
    padding: 20px 0;
  }
  .feature {
    flex-wrap: wrap;
    gap: 14px;
  }
  .links {
    margin: 0;
  }
  .symbol {
    display: none;
  }
}
@container (max-width:540px) {
  header {
    height: auto;
    display: flex;
    flex-direction: column;
    padding-bottom: 16px;
  }
  .quick {
    order: 1;
    flex-wrap: wrap;
    margin-top: 10px;
  }
}
</style>
