<script setup lang="ts">
withDefaults(defineProps<{
  type?: 'button' | 'submit' | 'reset';
  variant?: 'default' | 'primary' | 'danger' | 'plain' | 'history';
  compact?: boolean;
}>(), { type: 'button', variant: 'default' });

const variants = {
  default: 'border-line bg-white hover:enabled:bg-[#f1f5ef]',
  primary: 'border-accent bg-accent text-white hover:enabled:bg-[#184937]',
  danger: 'border-line bg-white text-danger hover:enabled:bg-[#f1f5ef]',
  plain: 'border-line bg-transparent text-left hover:enabled:bg-[#f1f5ef]',
  history: 'border-transparent bg-transparent text-left hover:enabled:bg-[#f1f5ef] aria-pressed:border-field aria-pressed:bg-white aria-pressed:shadow-[0_2px_7px_#223b3d08]',
};
</script>

<template>
  <button :type="type" class="cursor-pointer rounded-[7px] border text-[.88rem] leading-[normal] font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
    :class="[variants[variant], compact ? 'px-[.3rem] py-[.6rem]' : 'px-[.9rem] py-[.65rem]']">
    <slot />
  </button>
</template>
