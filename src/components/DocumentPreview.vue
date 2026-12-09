<script setup lang="ts">
import { computed } from 'vue';
import type { DocumentTemplate } from '../lib/document-templates';
import { formatCurrencyInput, money, type InvoiceFields, type Receipt } from '../lib/documents';
import type { Logo } from '../lib/logos';
import type { PreviewState } from '../lib/preview';
import DocumentTotals from './DocumentTotals.vue';
import UiButton from './UiButton.vue';

const props = defineProps<{
  draft: InvoiceFields;
  businessLogo?: Logo;
  preview: PreviewState;
  receipt?: Receipt;
  hasPayments: boolean;
  balanceCopy?: { payments: Pick<Receipt, 'id' | 'number' | 'date' | 'amount'>[]; paid: number; outstanding: number };
  documentTemplate: DocumentTemplate;
  invoicePrintable: boolean;
  canDeleteInvoice: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{
  logoError: []; printInvoice: []; deleteInvoice: []; printReceipt: []; showInvoice: []; showBalance: [];
}>();
const invoice = computed(() => props.receipt?.snapshot ?? props.draft);
const hasExpenses = computed(() => invoice.value.items.some((item) => item.kind === 'expense'));
const totals = computed(() => props.receipt?.totals ?? props.preview.totals);
const method = computed(() => props.receipt?.method ?? invoice.value.paymentMethod);
const documentNumber = computed(() => props.receipt?.number ?? (invoice.value.number || 'New invoice'));
const dateDetails = computed(() => props.receipt ? [
  { label: 'Payment date', value: props.receipt.date },
  { label: 'Invoice reference', value: invoice.value.number },
] : [
  { label: 'Invoice Date', value: invoice.value.date },
  { label: 'Due Date', value: invoice.value.dueDate && invoice.value.dueDate === invoice.value.date
    ? 'Due on Receipt' : invoice.value.dueDate },
]);
const taxLabel = computed(() => `Tax (${invoice.value.taxRate || '0'}%${hasExpenses.value ? ' on items + expense tax' : ''})`);
const partyLabel = 'text-eyebrow font-bold tracking-[.14em] text-muted uppercase';
const multiline = 'mt-1.5 mb-5 whitespace-pre-wrap wrap-anywhere [font:inherit]';
const documentTable = 'mt-4 w-full table-fixed border-collapse text-[.72rem]';
const headerCell = 'border-y px-[5px] py-[9px] text-right font-bold first:w-[45%] first:text-left print:border-y print:border-current print:bg-transparent print:text-inherit';
const cell = 'border-b border-[#e9ece6] px-[5px] py-2.5 text-right wrap-anywhere first:text-left';
</script>

<template>
  <section class="sticky top-5 [@media_screen_and_(max-width:1150px)]:static print:static" aria-labelledby="preview-heading">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
      <h2 id="preview-heading" tabindex="-1" class="text-[.9rem] font-bold tracking-[-.02em]">{{ receipt ? 'Receipt preview' : balanceCopy ? 'Current balance preview' : 'Live preview' }}</h2>
      <div v-if="receipt || balanceCopy" class="flex flex-wrap gap-2">
        <UiButton :disabled="disabled" @click="emit('showInvoice')">Back to invoice</UiButton>
        <UiButton v-if="receipt" :disabled="disabled" @click="emit('printReceipt')">Print receipt</UiButton>
        <UiButton v-else :disabled="disabled || !invoicePrintable" @click="emit('printInvoice')">Print / Save PDF</UiButton>
      </div>
      <div v-else id="preview-state" class="flex flex-wrap gap-2">
        <UiButton id="invoice-print" :disabled="disabled || !invoicePrintable" @click="emit('printInvoice')">Print invoice</UiButton>
        <UiButton v-if="hasPayments" :disabled="disabled || !invoicePrintable" @click="emit('showBalance')">View current balance</UiButton>
        <UiButton id="delete-invoice" variant="danger" aria-label="Delete invoice" :disabled="!canDeleteInvoice" @click="emit('deleteInvoice')">Delete</UiButton>
      </div>
    </div>
    <p v-if="!receipt && !invoicePrintable" class="hidden leading-normal print:block">Save the invoice before printing.</p>
    <article data-document :data-template="documentTemplate" :data-printable="!!receipt || invoicePrintable"
      class="border border-[#e1e5dd] bg-white px-7 py-8 text-[.8rem] wrap-anywhere shadow-[0_4px_22px_#223b3d09] [@media_screen]:min-h-min [@media_screen_and_(max-width:1150px)]:max-w-[700px] [@media_screen_and_(max-width:700px)]:px-4 [@media_screen_and_(max-width:700px)]:py-6 print:min-h-0 print:border-0 print:p-0 print:shadow-none print:data-[printable=false]:hidden">
      <header class="masthead print:break-inside-avoid">
        <div class="document-brand flex items-start justify-between gap-3 print:break-inside-avoid">
          <h2 class="document-title min-w-0 text-[1.65rem] font-bold tracking-[.04em]">{{ receipt ? 'RECEIPT' : 'INVOICE' }}<span v-if="balanceCopy" class="block text-copy font-semibold tracking-normal">Current balance</span></h2>
          <img v-if="businessLogo" id="preview-logo" class="mb-1.5 block max-h-[85px] max-w-[min(150px,40%)] object-contain object-right" alt="Business logo" :src="businessLogo.data" @error="emit('logoError')" />
        </div>
        <template v-if="documentTemplate === 'classic'">
          <p id="preview-number" class="mb-4 text-copy leading-normal text-muted">{{ documentNumber }}</p>
          <p id="preview-dates" class="my-4 text-copy leading-normal text-muted">
            <template v-for="(detail, index) in dateDetails" :key="detail.label">
              <br v-if="index" />{{ detail.label }}: {{ detail.value }}
            </template>
          </p>
        </template>
        <dl v-else class="document-metadata">
          <div>
            <dt>{{ receipt ? 'Receipt number' : 'Invoice number' }}</dt>
            <dd id="preview-number">{{ documentNumber }}</dd>
          </div>
          <div v-for="detail in dateDetails" :key="detail.label">
            <dt>{{ detail.label }}:</dt>
            <dd>{{ detail.value }}</dd>
          </div>
        </dl>
      </header>
      <div class="mt-4 grid grid-cols-[1fr_1fr] gap-[15px]">
        <div><span :class="partyLabel">From</span><pre id="preview-from" :class="multiline">{{ invoice.from }}</pre></div>
        <div><span :class="partyLabel">Bill to</span><pre id="preview-billTo" :class="multiline">{{ invoice.billTo }}</pre></div>
      </div>
      <table aria-label="Preview line items" :class="documentTable">
        <thead class="print:table-header-group"><tr class="print:break-inside-avoid"><th :class="headerCell">Description</th><th :class="headerCell">Qty</th><th :class="headerCell">{{ hasExpenses ? 'Price / expense' : 'Price' }}</th><th :class="headerCell">Total</th></tr></thead>
        <tbody id="preview-items">
          <tr v-for="(item, index) in invoice.items" :key="index" class="print:break-inside-avoid">
            <td :class="cell" class="whitespace-pre-wrap"><template v-if="item.kind === 'expense'"><strong>Expense</strong><br /></template>{{ item.description || (item.kind === 'expense' ? 'Expense description' : 'Item description') }}</td>
            <td v-if="item.kind === 'expense'" :class="cell" colspan="2">Subtotal: {{ formatCurrencyInput(item.subtotal, 2) ?? '--' }}<br />Tax: {{ formatCurrencyInput(item.tax, 2) ?? '--' }}</td>
            <template v-else><td :class="cell">{{ item.quantity }}</td><td :class="cell">{{ formatCurrencyInput(item.price, 6) ?? '--' }}</td></template>
            <td :class="cell" :title="receipt ? undefined : preview.lines[index]?.error || undefined">
              {{ receipt ? money(receipt.totals.lines[index]!) : preview.lines[index]?.text }}
            </td>
          </tr>
        </tbody>
      </table>
      <DocumentTotals class="document-totals" :totals="totals" :tax-label="taxLabel" :total-label="receipt || balanceCopy ? 'Invoice total' : 'Total'" :plain-total="!!balanceCopy" id-prefix="preview-" />
      <section v-if="balanceCopy" aria-labelledby="payments-heading" class="mt-6 border-t border-line pt-4">
        <h3 id="payments-heading" :class="partyLabel" class="print:break-after-avoid">Payments received</h3>
        <table aria-labelledby="payments-heading" :class="documentTable">
          <thead class="print:table-header-group"><tr class="print:break-inside-avoid"><th :class="headerCell">Payment date</th><th :class="headerCell">Receipt number</th><th :class="headerCell">Amount</th></tr></thead>
          <tbody><tr v-for="payment in balanceCopy.payments" :key="payment.id" class="print:break-inside-avoid">
            <td :class="cell">{{ payment.date }}</td><td :class="cell">{{ payment.number }}</td><td :class="cell">{{ money(payment.amount) }}</td>
          </tr></tbody>
        </table>
        <dl class="payment-summary mt-3 grid gap-2.5 tabular-nums print:break-inside-avoid">
          <div class="flex justify-between gap-2"><dt>Total paid:</dt><dd>{{ money(balanceCopy.paid) }}</dd></div>
          <div class="flex justify-between gap-2 border-t border-line pt-2.5 text-copy font-bold">
            <dt>{{ balanceCopy.outstanding < 0 ? 'Credit balance:' : balanceCopy.outstanding === 0 ? 'Paid in full:' : 'Balance due:' }}</dt>
            <dd>{{ money(Math.abs(balanceCopy.outstanding)) }}</dd>
          </div>
        </dl>
      </section>
      <section v-if="receipt" aria-labelledby="payment-summary-heading"
        class="payment-summary mt-6 border-t border-line pt-4 print:break-inside-avoid">
        <h3 id="payment-summary-heading" :class="partyLabel">Payment summary</h3>
        <dl class="mt-3 grid gap-2.5">
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-bold">
            <dt>Payment amount:</dt>
            <dd class="tabular-nums">{{ money(receipt.amount) }}</dd>
          </div>
          <div v-if="receipt.paidBefore > 0" class="flex flex-wrap justify-between gap-x-4 gap-y-1 text-muted">
            <dt>Previous payments:</dt>
            <dd class="tabular-nums">{{ money(receipt.paidBefore) }}</dd>
          </div>
          <div class="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line pt-2.5 font-bold">
            <dt>{{ receipt.balanceAfter < 0 ? 'Credit after this payment:' : 'Balance due:' }}</dt>
            <dd class="tabular-nums">{{ money(Math.abs(receipt.balanceAfter)) }}</dd>
          </div>
        </dl>
      </section>
      <div v-if="method || invoice.memo" class="mt-6 grid gap-4 border-t border-line pt-4"
        :class="{ 'grid-cols-[repeat(auto-fit,minmax(min(100%,175px),1fr))]': method && invoice.memo }">
        <div v-if="method" class="min-w-0">
          <h3 :class="partyLabel" class="print:break-after-avoid">{{ receipt ? 'Payment method' : 'Payment instructions' }}</h3>
          <p id="preview-method" class="mt-1.5 leading-normal whitespace-pre-wrap">{{ method }}</p>
        </div>
        <div v-if="invoice.memo" class="min-w-0">
          <h3 :class="partyLabel" class="print:break-after-avoid">Memo</h3>
          <p id="preview-memo" class="mt-1.5 leading-normal whitespace-pre-wrap">{{ invoice.memo }}</p>
        </div>
      </div>
    </article>
    <p class="my-[18px] text-center text-[.73rem] leading-normal text-muted print:hidden">US Letter &middot; Choose Save as PDF in the print dialog for a digital copy.</p>
  </section>
</template>

<style scoped>
[data-template="classic"] .masthead { display: contents; }

[data-template="modern"] {
  --document-accent: #255e4a;
}
[data-template="modern"] .masthead {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 1rem;
  border-left: 5px solid var(--document-accent);
  background: #e6f2ee;
  padding: 1rem;
}
[data-template="modern"] .document-brand {
  flex-direction: column;
  justify-content: center;
}
[data-template="modern"] #preview-logo {
  max-width: min(150px, 100%);
  object-position: left;
}
[data-template="modern"] .document-title {
  color: #173f33;
  font-size: clamp(1.25rem, 4vw, 2rem);
  letter-spacing: -.035em;
  line-height: 1.08;
}
[data-template="modern"] .document-metadata {
  display: grid;
  align-content: center;
  gap: .65rem;
  border-left: 1px solid #a0b6ac;
  padding-left: 1rem;
}
[data-template="modern"] .document-metadata dd {
  color: #173f33;
  font-weight: 700;
}
[data-template="modern"] th {
  border-color: var(--document-accent);
  background: #f0f6f3;
  color: #173f33;
}
[data-template="modern"] .document-totals > :deep(div:last-child) {
  border-top: 2px solid var(--document-accent);
  color: #173f33;
  font-size: 1rem;
}

[data-template="minimal"] {
  --color-muted: #505050;
  --color-line: #bcbcbc;
  color: #202020;
}
[data-template="minimal"] .document-metadata {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: .5rem;
  margin-top: .75rem;
  border-block: 1px solid var(--color-line);
  padding-block: .65rem;
}
[data-template="minimal"] .document-metadata dd { margin-top: .2rem; }
[data-template="minimal"] .document-title { font-size: 1.25rem; font-weight: 500; letter-spacing: .1em; }
[data-template="minimal"] table { margin-top: 1.5rem; }
[data-template="minimal"] th { border-color: #bcbcbc; font-weight: 500; }
[data-template="minimal"] td { border-color: #e0e0e0; }
[data-template="minimal"] :is(.document-totals, .payment-summary) {
  width: min(100%, 17rem);
  margin-left: auto;
}
.document-metadata dt {
  color: var(--color-muted);
  font-size: var(--text-eyebrow);
}
.document-metadata dd { font-variant-numeric: tabular-nums; }

@media print {
  [data-template="modern"] .document-title { font-size: 2rem; }
}

@media screen and (max-width: 380px) {
  [data-template="modern"] .masthead { grid-template-columns: minmax(0, 1fr); }
  [data-template="modern"] .document-metadata {
    border-left: 0;
    border-top: 1px solid #a0b6ac;
    padding: .75rem 0 0;
  }
}
</style>
