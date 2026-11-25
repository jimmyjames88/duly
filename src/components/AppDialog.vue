<script setup lang="ts">
import { useTemplateRef, watch } from 'vue';

defineProps<{ id: string; label: string }>();
const open = defineModel<boolean>('open', { required: true });
const dialog = useTemplateRef<HTMLDialogElement>('dialog');

watch(open, (value) => {
  const element = dialog.value;
  if (!element) throw new Error('The dialog is not available.');
  if (value && !element.open) element.showModal();
  if (!value && element.open) element.close();
}, { flush: 'post' });
</script>

<template>
  <dialog :id="id" ref="dialog" :aria-label="label" @close="open = false">
    <slot />
  </dialog>
</template>
