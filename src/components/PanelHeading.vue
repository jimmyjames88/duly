<script setup lang="ts">
defineProps<{ headingId: string; title: string; badge: string; badgeId?: string }>();
</script>

<template>
  <div class="mb-[22px] flex items-center justify-between gap-2.5">
    <h2 :id="headingId" class="text-[1.1rem] font-bold tracking-[-.02em]">{{ title }}</h2>
    <span :id="badgeId" class="rounded-[5px] bg-[#f0f3ec] px-2 py-[5px] text-[.7rem] whitespace-nowrap text-[#53705a]">{{ badge }}</span>
  </div>
</template>
