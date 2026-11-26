<script setup lang="ts">
defineOptions({ inheritAttrs: false });
defineProps<{ label: string; compact?: boolean; labelClass?: string }>();
const value = defineModel<string>({ required: true });
</script>

<template>
  <label class="block min-w-0 font-semibold" :class="[compact ? 'text-[.7rem]' : 'text-copy', labelClass]">
    {{ label + ($slots.default ? ' ' : '') }}<slot />
    <input v-bind="$attrs" v-model="value" class="mt-[.4rem] w-full rounded-md border border-field bg-white text-ink focus:outline-3 focus:outline-offset-2 focus:outline-focus"
      :class="compact ? 'px-[.4rem] py-[.6rem]' : 'px-3 py-[.65rem]'" />
  </label>
</template>
