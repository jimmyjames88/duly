<script setup lang="ts">
import { computed } from 'vue';
import { money, type InvoiceFields, type Receipt } from '../lib/documents';
import type { PreviewState } from '../lib/preview';
import DocumentTotals from './DocumentTotals.vue';
import UiButton from './UiButton.vue';

const props = defineProps<{
  draft: InvoiceFields;
  preview: PreviewState;
  receipt?: Receipt;
  invoicePrintable: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{ logoError: []; printReceipt: []; showInvoice: [] }>();
const invoice = computed(() => props.receipt?.snapshot ?? props.draft);
const hasExpenses = computed(() => invoice.value.items.some((item) => item.kind === 'expense'));
const totals = computed(() => props.receipt?.totals ?? props.preview.totals);
const method = computed(() => props.receipt?.method ?? invoice.value.paymentMethod);
const taxLabel = computed(() => `Tax (${invoice.value.taxRate || '0'}%${hasExpenses.value ? ' on items + expense tax' : ''})`);
const partyLabel = 'text-eyebrow font-bold tracking-[.14em] text-muted uppercase';
const multiline = 'mt-1.5 mb-5 whitespace-pre-wrap wrap-anywhere [font:inherit]';
const headerCell = 'bg-ink px-[5px] py-[9px] text-right font-bold text-white print:border-y print:border-current print:bg-transparent print:text-inherit';
const cell = 'border-b border-[#e9ece6] px-[5px] py-2.5 text-right wrap-anywhere';
</script>

<template>
  <section class="sticky top-5 [@media_screen_and_(max-width:1150px)]:static print:static" aria-labelledby="preview-heading">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
      <h2 id="preview-heading" tabindex="-1" class="text-[.9rem] font-bold tracking-[-.02em]">{{ receipt ? 'Receipt preview' : 'Live preview' }}</h2>
      <div v-if="receipt" class="flex flex-wrap gap-2">
        <UiButton :disabled="disabled" @click="emit('showInvoice')">Back to invoice</UiButton>
        <UiButton :disabled="disabled" @click="emit('printReceipt')">Print receipt</UiButton>
      </div>
      <span v-else id="preview-state" :class="partyLabel">{{ invoicePrintable ? 'Saved invoice' : 'Unsaved draft' }}</span>
    </div>
    <p v-if="!receipt && !invoicePrintable" class="hidden leading-normal print:block">Save the invoice before printing.</p>
    <article data-document :data-printable="!!receipt || invoicePrintable"
      class="border border-[#e1e5dd] bg-white px-7 py-8 text-[.8rem] wrap-anywhere shadow-[0_4px_22px_#223b3d09] [@media_screen]:min-h-min [@media_screen_and_(max-width:1150px)]:max-w-[700px] [@media_screen_and_(max-width:700px)]:px-4 [@media_screen_and_(max-width:700px)]:py-6 print:min-h-0 print:border-0 print:p-0 print:shadow-none print:data-[printable=false]:hidden">
      <div class="flex items-start justify-between gap-3 print:break-inside-avoid">
        <h2 class="mb-1.5 text-[1.65rem] font-bold tracking-[.04em]">{{ receipt ? 'PAYMENT RECEIPT' : 'INVOICE' }}</h2>
        <img v-if="invoice.logo" id="preview-logo" class="mb-1.5 block max-h-[85px] max-w-[min(150px,40%)] object-contain object-right" alt="Business logo" :src="invoice.logo.data" @error="emit('logoError')" />
      </div>
      <p id="preview-number" class="mb-4 text-copy leading-normal text-muted">{{ receipt?.number ?? (invoice.number || 'New invoice') }}</p>
      <p v-if="receipt" id="preview-dates" class="my-4 text-copy leading-normal text-muted">
        Payment date: {{ receipt.date }}
        <br />Invoice reference: {{ invoice.number }}
      </p>
      <p v-else id="preview-dates" class="my-4 text-copy leading-normal text-muted">
        Invoice Date: {{ invoice.date }}
        <br />Due Date: {{ invoice.dueDate }}
      </p>
      <div class="mt-4 grid grid-cols-[1fr_1fr] gap-[15px]">
        <div><span :class="partyLabel">From</span><pre id="preview-from" :class="multiline">{{ invoice.from }}</pre></div>
        <div><span :class="partyLabel">Bill to</span><pre id="preview-billTo" :class="multiline">{{ invoice.billTo }}</pre></div>
      </div>
      <table aria-label="Preview line items" class="mt-4 w-full table-fixed border-collapse text-[.72rem]">
        <thead class="print:table-header-group"><tr class="print:break-inside-avoid"><th :class="headerCell" class="w-[45%] first:text-left">Description</th><th :class="headerCell">Qty</th><th :class="headerCell">{{ hasExpenses ? 'Price / expense' : 'Price' }}</th><th :class="headerCell">Total</th></tr></thead>
        <tbody id="preview-items">
          <tr v-for="(item, index) in invoice.items" :key="index" class="print:break-inside-avoid">
            <td :class="cell" class="whitespace-pre-wrap first:text-left"><template v-if="item.kind === 'expense'"><strong>Expense</strong><br /></template>{{ item.description || (item.kind === 'expense' ? 'Expense description' : 'Item description') }}</td>
            <td v-if="item.kind === 'expense'" :class="cell" colspan="2">Subtotal: {{ item.subtotal || '--' }}<br />Tax: {{ item.tax || '--' }}</td>
            <template v-else><td :class="cell">{{ item.quantity }}</td><td :class="cell">{{ item.price }}</td></template>
            <td :class="cell" :title="receipt ? undefined : preview.lines[index]?.error || undefined">
              {{ receipt ? money(receipt.totals.lines[index]!) : preview.lines[index]?.text }}
            </td>
          </tr>
        </tbody>
      </table>
      <DocumentTotals :totals="totals" :tax-label="taxLabel" :total-label="receipt ? 'Invoice total' : 'Total'" id-prefix="preview-" />
      <p v-if="receipt" class="mb-4 leading-normal"><strong>Amount received: {{ money(receipt.amount) }}</strong></p>
      <p v-if="method" id="preview-method" class="mb-4 text-copy leading-normal whitespace-pre-wrap text-muted">Payment method: {{ method }}</p>
      <template v-if="receipt">
        <p class="mb-4 leading-normal">Previous payments: {{ money(receipt.paidBefore) }}</p>
        <p class="mb-4 leading-normal"><strong>{{ receipt.balanceAfter < 0 ? 'Credit' : 'Balance' }} after this payment: {{ money(Math.abs(receipt.balanceAfter)) }}</strong></p>
        <p class="mb-4 text-copy leading-normal text-muted">This receipt acknowledges only the amount received above. Invoice details and balance reflect the time this receipt was recorded.</p>
      </template>
      <pre v-if="invoice.memo" id="preview-memo" :class="multiline">{{ invoice.memo }}</pre>
    </article>
    <p class="my-[18px] text-center text-[.73rem] leading-normal text-muted print:hidden">US Letter &middot; Choose Save as PDF in the print dialog for a digital copy.</p>
  </section>
</template>
