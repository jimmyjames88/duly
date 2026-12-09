<script setup lang="ts">
import { money, type Totals } from '../lib/documents';

withDefaults(defineProps<{
  totals?: Totals;
  taxLabel?: string;
  totalLabel: string;
  plainTotal?: boolean;
  idPrefix?: string;
}>(), { taxLabel: 'Tax', idPrefix: '' });
</script>

<template>
  <div class="mb-[18px] grid gap-[9px] print:break-inside-avoid" :class="idPrefix ? 'mt-6' : 'mt-[18px]'">
    <div class="flex justify-between gap-3.5"><span>Subtotal</span><span :id="`${idPrefix}subtotal`">{{ totals ? money(totals.subtotal) : '--' }}</span></div>
    <div class="flex justify-between gap-3.5"><span :id="idPrefix ? `${idPrefix}tax-label` : undefined">{{ taxLabel }}</span><span :id="`${idPrefix}tax`">{{ totals ? money(totals.tax) : '--' }}</span></div>
    <div class="flex justify-between gap-3.5 border-t border-line pt-[13px]" :class="plainTotal ? 'font-normal' : 'font-bold'"><span>{{ totalLabel }}</span><span :id="`${idPrefix}total`">{{ totals ? money(totals.total) : '--' }}</span></div>
  </div>
</template>
