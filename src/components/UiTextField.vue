<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const props = defineProps<{ label: string; compact?: boolean; labelClass?: string; leadingZero?: boolean; decimalKeysOnly?: boolean }>();
const value = defineModel<string>({ required: true });

function addLeadingZero(): void {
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
    <input v-bind="$attrs" v-model="value" class="mt-[.4rem] w-full rounded-md border border-field bg-white text-ink focus:outline-3 focus:outline-offset-2 focus:outline-focus"
      :class="compact ? 'px-[.4rem] py-[.6rem]' : 'px-3 py-[.65rem]'" @blur="addLeadingZero" @keydown="restrictDecimalKeys" />
  </label>
</template>
