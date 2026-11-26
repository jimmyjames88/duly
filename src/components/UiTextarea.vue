<script setup lang="ts">
import { useTemplateRef } from 'vue';

defineOptions({ inheritAttrs: false });
defineProps<{ label: string; compact?: boolean; labelClass?: string }>();
const value = defineModel<string>({ required: true });
const control = useTemplateRef<HTMLTextAreaElement>('control');
defineExpose({ focus: () => control.value?.focus() });
</script>

<template>
  <label class="block min-w-0 font-semibold" :class="[compact ? 'text-[.7rem]' : 'text-copy', labelClass]">
    {{ label + ($slots.default ? ' ' : '') }}<slot />
    <textarea ref="control" v-bind="$attrs" v-model="value" class="mt-[.4rem] w-full resize-y rounded-md border border-field bg-white text-ink focus:outline-3 focus:outline-offset-2 focus:outline-focus"
      :class="compact ? 'h-[42px] min-h-[42px] px-[.4rem] py-[.6rem]' : 'min-h-[85px] px-3 py-[.65rem]'"></textarea>
  </label>
</template>
