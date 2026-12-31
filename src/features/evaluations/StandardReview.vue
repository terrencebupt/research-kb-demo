<script setup lang="ts">
import { ref } from 'vue'
import { decideStandard, releaseStandard, type Book } from '../../application/evaluations'
import { roles } from '../../domain/model'
import type { Dataset } from '../../domain/evaluations'
import { useSession } from '../../application/session'
const props = defineProps<{ item: NonNullable<Book['standards']>[number] }>()
const emit = defineEmits<{ refresh: []; published: [Dataset]; correct: [] }>()
const session = useSession()
const note = ref(''),
  busy = ref(false),
  error = ref('')
async function save(pass?: boolean) {
  if (busy.value) return
  busy.value = true
  try {
    const { id, revision } = props.item
    const ctx = session.data!.context
    if (pass === undefined) emit('published', await releaseStandard(ctx, id, revision))
    else {
      await decideStandard(ctx, id, revision, pass, note.value)
      emit('refresh')
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <section class="panel stack">
    <div class="line">
      <h2>{{ item.name }} · v{{ item.version }}</h2>
      <strong class="state">{{
        !item.decision ? '待独立复核' : item.decision.pass ? '复核通过' : '已退回'
      }}</strong>
    </div>
    <small
      >{{ item.libraryName }} · 标注人 {{ roles[item.author] }} ·
      {{ new Date(item.submitted).toLocaleString() }}</small
    >
    <div class="callout stack">
      <strong>{{ item.code }}　{{ item.question }}</strong>
      <span>上文 · {{ item.prior || '无' }}</span>
      <span>{{ item.action }} · {{ item.endpoint }} · {{ item.risk }}风险</span>
    </div>
    <h3>评分标准</h3>
    <dl>
      <dt>必答内容</dt>
      <dd>{{ item.expected }}</dd>
      <dt>可选事实</dt>
      <dd>{{ item.optional || '无' }}</dd>
      <dt>禁答内容</dt>
      <dd>{{ item.forbid || '无' }}</dd>
      <dt>拒答或澄清</dt>
      <dd>{{ item.condition }}</dd>
    </dl>
    <h3>所选原文 · {{ item.anchors.length }} 组</h3>
    <p>{{ item.editions.join('、') || '不应引用' }}</p>
    <div v-for="(a, i) in item.anchors" :key="i" class="excerpt">
      <div v-for="(e, j) in [a, ...a.alternatives]" :key="j">
        <small
          >{{ j ? '等价' : '必需' }} · {{ e.title }} v{{ e.v }} · 第 {{ e.page }} 页 · 行起点
          {{ e.start ?? '未采集' }}</small
        >
        <p>{{ e.quote }}</p>
      </div>
    </div>
    <p role="alert" v-if="error">{{ error }}</p>
    <p v-if="item.decision" class="callout">
      复核人 {{ roles[item.decision.by] }} · {{ new Date(item.decision.at).toLocaleString() }}　{{
        item.decision.note
      }}
    </p>
    <template v-if="item.own">
      <p v-if="!item.decision">
        等待另一名库编辑在「评测中心 → 题集管理」复核。通过后请刷新并发布。<br />
        <RouterLink class="text-action" to="/demo/tools">切换演示身份</RouterLink>
        · 选择其他已获授权的库编辑，再返回首页进入评测中心。
      </p>
      <button
        v-else-if="item.decision.pass"
        class="action primary"
        :disabled="busy"
        @click="save()"
      >
        发布已复核版本
      </button>
      <button v-else class="action" @click="emit('correct')">修改并重新送审</button>
    </template>
    <RouterLink v-else-if="item.decision" class="text-action" to="/demo/tools"
      >切换演示身份，返回标注人账号</RouterLink
    >
    <template v-else-if="!item.decision">
      <label
        >复核依据<textarea
          maxlength="500"
          rows="2"
          v-model="note"
          placeholder="核对终点、稿件、证据位置和禁止推断"
        />
      </label>
      <div class="line">
        <button class="action" :disabled="busy || !note.trim()" @click="save(false)">
          退回修改</button
        ><button class="action primary" :disabled="busy || !note.trim()" @click="save(true)">
          复核通过
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
dl {
  display: grid;
  grid-template-columns: 6rem 1fr;
  gap: 12px;
  margin: 0;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.excerpt {
  border-left: 3px solid var(--line);
  padding-left: 14px;
  overflow-wrap: anywhere;
}
</style>
