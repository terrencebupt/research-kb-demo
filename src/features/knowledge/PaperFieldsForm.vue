<script setup lang="ts">
import { computed } from 'vue'
import { editionKinds, pendingFields, type PaperFields, type PaperRecord } from '../../domain/paper'
const props = defineProps<{ record: PaperRecord }>()
const fields = defineModel<PaperFields>({ required: true })
const pending = computed(() => pendingFields(fields.value))
const changed = computed(
  () => JSON.stringify(fields.value) !== JSON.stringify(props.record.detected),
)
</script>
<template>
  <div class="stack paper-form">
    <div class="line">
      <strong>论文信息</strong>
      <button class="plain" type="button" v-if="changed" @click="fields = { ...record.detected }">
        恢复识别值
      </button>
    </div>
    <div class="caption">
      {{ record.pages }} 页 · {{ record.anchors.length }} 处原文线索 ·
      元数据可能仅含首位作者或卷期年份，请核对
    </div>
    <label class="label"
      >论文题名<textarea
        v-model.trim="fields.title"
        class="field"
        rows="2"
        maxlength="1000"
        placeholder="未识别，可补充"
      ></textarea>
    </label>
    <label class="label"
      >作者<input
        class="field"
        v-model.trim="fields.authors"
        maxlength="1000"
        placeholder="核对作者及顺序"
    /></label>
    <label class="label"
      >DOI<input class="field" v-model.trim="fields.doi" maxlength="1000" placeholder="10.xxxx/…"
    /></label>
    <label class="label"
      >期刊或平台<input
        class="field"
        v-model.trim="fields.venue"
        maxlength="1000"
        placeholder="未识别，可补充"
    /></label>
    <div class="pair">
      <label class="label"
        >发表类型<select v-model="fields.kind" class="field">
          <option v-for="k of editionKinds" :key="k">{{ k }}</option>
        </select></label
      >
      <label class="label"
        >发表年份<input
          v-model.trim="fields.year"
          class="field"
          maxlength="4"
          inputmode="numeric"
          placeholder="YYYY"
      /></label>
    </div>
    <small v-if="pending" class="caption">待补充　{{ pending }}。可入库后再核对。</small>
    <small v-if="record.emptyPages.length" class="field-error"
      >第 {{ record.emptyPages.join('、') }} 页未读到文字，需核对原件。</small
    >
  </div>
</template>
<style scoped>
.paper-form {
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--soft);
  gap: 10px;
}
.pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
.paper-form .field {
  width: 100%;
  min-width: 0;
}
</style>
