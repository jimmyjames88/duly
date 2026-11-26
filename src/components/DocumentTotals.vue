<script setup lang="ts">
import { money, type Totals } from '../lib/documents';

withDefaults(defineProps<{
  totals?: Totals;
  taxLabel?: string;
  totalLabel: string;
  idPrefix?: string;
}>(), { taxLabel: 'Tax', idPrefix: '' });
</script>

<template>
  <div class="mb-[18px] grid gap-[9px] print:break-inside-avoid" :class="idPrefix ? 'mt-6' : 'mt-[18px]'">
    <div class="flex justify-between gap-3.5"><span>Subtotal</span><strong :id="`${idPrefix}subtotal`">{{ totals ? money(totals.subtotal) : '--' }}</strong></div>
    <div class="flex justify-between gap-3.5"><span :id="idPrefix ? `${idPrefix}tax-label` : undefined">{{ taxLabel }}</span><strong :id="`${idPrefix}tax`">{{ totals ? money(totals.tax) : '--' }}</strong></div>
    <div class="flex justify-between gap-3.5 border-t border-line pt-[13px] font-bold"><span>{{ totalLabel }}</span><strong :id="`${idPrefix}total`">{{ totals ? money(totals.total) : '--' }}</strong></div>
  </div>
</template>
