<script setup lang="ts">
import { useId } from 'vue';
import { documentTemplates, type DocumentTemplate } from '../lib/document-templates';

const templateChoice = defineModel<DocumentTemplate>({ required: true });
const id = useId();
</script>

<template>
  <fieldset class="min-w-0" :aria-describedby="`${id}-scope`">
    <legend class="text-copy font-semibold">Document template</legend>
    <p :id="`${id}-scope`" class="mt-1 text-xs leading-normal text-muted">Applies to all invoices and receipts after you click Save settings.</p>
    <div class="mt-3 mb-5 grid gap-2 min-[400px]:grid-cols-3">
      <label v-for="(template, key) in documentTemplates" :key="key"
        class="template-card min-w-0 cursor-pointer rounded-md border border-line p-2 text-xs">
        <input v-model="templateChoice" class="sr-only" type="radio" :name="`${id}-template`" :value="key"
          :aria-labelledby="`${id}-${key}-label`" :aria-describedby="`${id}-${key}-description`" />
        <span aria-hidden="true" class="sample mb-2 bg-white" :data-sample="key"><i></i><i></i><i></i></span>
        <strong :id="`${id}-${key}-label`" class="card-title flex items-center justify-between gap-1">{{ template.label }}</strong>
        <span :id="`${id}-${key}-description`" class="mt-1 block text-muted">{{ template.description }}</span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.template-card:has(:checked) { border-color: var(--color-accent); background: #f0f6f3; }
.template-card:has(:focus-visible) { outline: 3px solid var(--color-accent); outline-offset: 2px; }
.template-card:has(:disabled) { cursor: default; opacity: .6; }
.card-title::after {
  content: "";
  flex: none;
  width: .8rem;
  height: .8rem;
  border: 1px solid var(--color-muted);
  border-radius: 50%;
}
.template-card:has(:checked) .card-title::after {
  border: .25rem solid var(--color-accent);
}
.sample {
  display: grid;
  align-content: start;
  gap: 5px;
  height: 3.5rem;
  padding: 7px;
  border: 1px solid var(--color-line);
}
.sample i { border-top: 1px solid var(--color-muted); }
.sample i:first-child { height: 5px; width: 45%; border-top: 3px solid var(--color-ink); }
.sample i:last-child { justify-self: end; width: 30%; }
.sample[data-sample="modern"] i:first-child {
  display: grid;
  grid-template-columns: 3fr 2fr;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 14px;
  padding-inline: 3px;
  background: #e6f2ee;
  border: 0;
  border-left: 3px solid #255e4a;
}
.sample[data-sample="modern"] i:first-child::before { content: ""; width: 80%; border-top: 3px solid #255e4a; }
.sample[data-sample="modern"] i:first-child::after { content: ""; height: 8px; background: repeating-linear-gradient(#65847a 0 1px, transparent 1px 3px); }
.sample[data-sample="minimal"] i { border-color: #777; }
.sample[data-sample="minimal"] i:first-child { height: 3px; width: 26%; border-top: 2px solid #222; }
.sample[data-sample="minimal"] i:nth-child(2) {
  height: 9px;
  border-bottom: 1px solid #aaa;
  background: repeating-linear-gradient(to right, #ddd 0 25%, transparent 25% 33.333%);
  background-size: 100% 3px;
  background-position: center;
  background-repeat: no-repeat;
}
</style>
