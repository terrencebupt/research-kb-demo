<script setup lang="ts">
import type { Claim, PaperAnswer } from '../../domain/paperQA'
const props = defineProps<{ answer: PaperAnswer; inline?: boolean; selected?: string }>()
const emit = defineEmits<{ inspect: [claim: Claim] }>()
function inspect(id: string) {
  const claim = props.answer.facts.find((f) => f.id === id)
  if (claim) emit('inspect', claim)
}
function pieces(text: string, lead: boolean) {
  const split = lead && text.indexOf('。') < text.length - 1 ? text.indexOf('。') + 1 : 0
  const out = split ? [{ kind: 'lead', text: text.slice(0, split) }] : []
  return out.concat(
    text
      .slice(split)
      .split(
        /(已撤回|P = [0-9.]*[0-9]|\b(?:a?RR|a?RD|HR|OR) -?[\d.]*\d|未达到统计学?显著性|达到统计学?显著性|95% CI -?[\d.]+ 至 -?[\d.]*\d)/,
      )
      .map((text, i) => ({
        text,
        kind:
          i % 2
            ? text === '已撤回'
              ? 'withdrawn'
              : text.startsWith('95%')
                ? 'interval'
                : 'value'
            : '',
      })),
  )
}
</script>
<template>
  <div v-if="answer.delivery" class="delivery" aria-label="正式回答">
    <template v-for="(p, index) in answer.delivery.paragraphs" :key="p.id">
      <h4 v-if="p.heading">{{ p.heading }}</h4>
      <p
        :data-claim="p.id"
        :data-purpose="p.purpose"
        :class="{ related: selected && p.citations.some((c) => c.id === selected) }"
      >
        <strong v-if="!p.heading && p.purpose === '引用建议'">建议引用｜</strong
        ><template v-for="(part, i) in pieces(p.text, !index && p.purpose === '结论')" :key="i"
          ><strong v-if="part.kind" :class="part.kind">{{ part.text }}</strong
          ><template v-else>{{ part.text }}</template></template
        ><template v-for="c in p.citations" :key="c.id"
          ><button
            v-if="inline"
            class="cite"
            :aria-label="c.id"
            :data-evidence="c.id"
            :aria-pressed="selected === c.id"
            :title="c.role + ' · ' + p.scope"
            @click="inspect(c.id)"
            v-text="'[' + c.id + ']'"
          ></button
          ><span v-else>[{{ c.id }}]</span></template
        >
      </p>
    </template>
  </div>
  <small v-else class="mode">历史记录 · 仅展示当时保存的摘要和可用依据，未采集正式正文</small>
</template>
<style scoped>
.delivery {
  font-size: 15px;
  line-height: 1.82;
  overflow-wrap: anywhere;
  color: #27354a;
  letter-spacing: 0.005em;
}
.delivery p {
  margin: 0 0 9px;
}
.delivery h4 {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.6;
  margin: 17px 0 5px;
  color: #18243b;
}
.delivery .lead {
  display: block;
  font-size: 17px;
  line-height: 1.62;
  margin-bottom: 7px;
  font-weight: 650;
  color: #111b33;
}
.delivery .value {
  font-weight: 600;
  color: #16233b;
}
.delivery .interval {
  font-weight: 500;
}
.delivery .withdrawn {
  color: #984313;
  font-weight: 600;
}
.delivery [data-purpose='引用建议'] {
  border-left: 3px solid var(--kb-accent, #4257ab);
  padding: 8px 14px;
  background: var(--soft, #f5f7fb);
  border-radius: 0 7px 7px 0;
}
.delivery [data-purpose='适用边界'] {
  font-size: 14px;
  color: #526079;
}
.delivery .cite,
.delivery span {
  display: inline-flex;
  align-items: center;
  vertical-align: 1px;
  color: var(--kb-accent, #4056ae);
  font-size: 12px;
  font-weight: 600;
  background: var(--soft, #f0f4ff);
  border: 0;
  border-radius: 5px;
  line-height: 1.66;
  margin-inline: 2px;
  padding: 0 4px;
}
.delivery .cite:hover,
.delivery .cite[aria-pressed='true'] {
  background: var(--kb-accent, #4056ae);
  color: white;
}
.delivery .related {
  box-shadow: -3px 0 0 var(--kb-accent);
  padding-left: 10px;
  background: var(--soft);
}
.delivery .cite:focus-visible {
  outline: 2px solid var(--kb-accent);
  outline-offset: 2px;
}
.mode {
  display: block;
  margin-bottom: 6px;
  color: var(--secondary);
}
@container (max-width:610px) {
  .delivery {
    line-height: 1.74;
  }
  .delivery .lead {
    font-size: 16px;
  }
  .delivery h4 {
    margin-top: 13px;
  }
  .delivery .cite {
    padding: 2px 5px;
  }
}
</style>
