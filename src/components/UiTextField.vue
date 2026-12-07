<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatCurrencyInput } from '../lib/documents';

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  label: string;
  compact?: boolean;
  labelClass?: string;
  leadingZero?: boolean;
  decimalKeysOnly?: boolean;
  currencyPrecision?: 2 | 6;
}>();
const value = defineModel<string>({ required: true });
const focused = ref(false);
const displayValue = computed({
  get: () => props.currencyPrecision && !focused.value
    ? formatCurrencyInput(value.value, props.currencyPrecision) ?? value.value
    : value.value,
  set: (text: string) => { value.value = text; },
});

function focus(event: FocusEvent): void {
  focused.value = true;
  // Select the raw amount after replacing the formatted text, so typing can replace it.
  const input = event.currentTarget;
  if (props.currencyPrecision && input instanceof HTMLInputElement && input.value !== value.value) {
    input.value = value.value;
    input.select();
  }
}

function blur(): void {
  focused.value = false;
  if (props.leadingZero && /^\.\d+$/.test(value.value)) value.value = `0${value.value}`;
}

function restrictDecimalKeys(event: KeyboardEvent): void {
  if (!props.decimalKeysOnly || event.ctrlKey || event.metaKey || event.key.length !== 1) return;
  if (/^\d$/.test(event.key)) return;
  if (event.key === '.' && event.currentTarget instanceof HTMLInputElement) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const unselected = value.slice(0, selectionStart ?? value.length) + value.slice(selectionEnd ?? value.length);
    if (!unselected.includes('.')) return;
  }
  event.preventDefault();
}
</script>

<template>
  <label class="block min-w-0 font-semibold" :class="[compact ? 'text-[.7rem]' : 'text-copy', labelClass]">
    {{ label + ($slots.default ? ' ' : '') }}<slot />
    <input v-bind="$attrs" v-model="displayValue" class="mt-[.4rem] w-full rounded-md border border-field bg-white text-ink focus:outline-3 focus:outline-offset-2 focus:outline-focus"
      :class="compact ? 'px-[.4rem] py-[.6rem]' : 'px-3 py-[.65rem]'" @focus="focus" @blur="blur" @keydown="restrictDecimalKeys" />
  </label>
</template>
