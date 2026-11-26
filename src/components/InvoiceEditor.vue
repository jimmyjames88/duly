<script setup lang="ts">
import { nextTick, toRaw, useTemplateRef } from 'vue';
import { type InvoiceFields, type LineItem } from '../lib/documents';
import type { PreviewState } from '../lib/preview';
import DocumentTotals from './DocumentTotals.vue';
import PanelHeading from './PanelHeading.vue';
import UiButton from './UiButton.vue';
import UiTextarea from './UiTextarea.vue';
import UiTextField from './UiTextField.vue';

const draft = defineModel<InvoiceFields>({ required: true });
defineProps<{
  title: string;
  disabled: boolean;
  canPrint: boolean;
  canDelete: boolean;
  hasReceipts: boolean;
  status: string;
  preview: PreviewState;
}>();
const emit = defineEmits<{
  save: [];
  print: [];
  delete: [];
  error: [message: string];
}>();
const descriptions = useTemplateRef<InstanceType<typeof UiTextarea>[]>('descriptions');
const rowKeys = new WeakMap<LineItem, number>();
let nextRowId = 0;
function rowKey(item: LineItem): number {
  const raw = toRaw(item);
  let key = rowKeys.get(raw);
  if (key === undefined) {
    key = nextRowId++;
    rowKeys.set(raw, key);
  }
  return key;
}
async function addItem(item: LineItem): Promise<void> {
  draft.value.items.push(item);
  await nextTick();
  descriptions.value?.at(-1)?.focus();
}
function removeItem(index: number): void {
  if (draft.value.items.length <= 1) {
    emit('error', 'An invoice must have at least one line item.');
    return;
  }
  draft.value.items.splice(index, 1);
}
</script>

<template>
  <section class="rounded-xl border border-line bg-white p-6 [@media_screen_and_(max-width:700px)]:px-3.5 [@media_screen_and_(max-width:700px)]:py-[18px]" aria-labelledby="editor-title">
    <PanelHeading heading-id="editor-title" :title="title" badge="CAD · Letter" />
    <form id="invoice-form" @submit.prevent="emit('save')">
      <fieldset id="invoice-controls" class="min-w-0" :disabled="disabled">
        <div class="mb-[18px] grid grid-cols-3 gap-4 [@media_screen_and_(max-width:700px)]:grid-cols-1">
          <UiTextField v-model="draft.number" label="Invoice number" name="number" required maxlength="10000" placeholder="INV-001" />
          <UiTextField v-model="draft.date" label="Invoice date" name="date" type="date" required />
          <UiTextField v-model="draft.dueDate" label="Due date" name="dueDate" type="date" required />
        </div>
        <div class="mb-[18px] grid grid-cols-2 gap-4">
          <UiTextarea v-model="draft.from" label="From" name="from" required maxlength="10000" placeholder="Business name&#10;Address&#10;Contact details" />
          <UiTextarea v-model="draft.billTo" label="Bill to" name="billTo" required maxlength="10000" placeholder="Client name&#10;Address&#10;Contact details" />
        </div>
        <div class="mt-[22px] border-t border-divider pt-5">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-[.95rem] font-bold">Line items</h3>
            <div class="flex flex-wrap gap-2">
              <UiButton :disabled="draft.items.length >= 500" @click="addItem({ kind: 'expense', description: '', subtotal: '', tax: '0' })">+ Add expense</UiButton>
              <UiButton id="add-item" :disabled="draft.items.length >= 500" @click="addItem({ description: '', quantity: '1', price: '0' })">+ Add item</UiButton>
            </div>
          </div>
          <div id="items">
            <div v-for="(item, index) in draft.items" :key="rowKey(item)" data-item-row
              class="mb-3 grid grid-cols-[minmax(80px,1fr)_minmax(50px,.4fr)_minmax(65px,.5fr)_minmax(60px,.5fr)_28px] items-start gap-2 [@media_screen_and_(min-width:1450px)]:grid-cols-[minmax(140px,1fr)_80px_110px_100px_30px] [@media_screen_and_(max-width:700px)]:grid-cols-[1fr_1fr_1fr_30px]">
              <UiTextarea ref="descriptions" v-model="item.description" compact label-class="[@media_screen_and_(max-width:700px)]:col-span-full"
                :label="item.kind === 'expense' ? 'Expense description' : 'Description'" data-field="description" required maxlength="10000" :aria-label="item.kind === 'expense' ? 'Expense description' : 'Item description'" />
              <template v-if="item.kind === 'expense'">
                <UiTextField v-model="item.subtotal" label="Subtotal" compact inputmode="decimal" required aria-label="Expense subtotal" />
                <UiTextField v-model="item.tax" label="Tax" compact inputmode="decimal" required aria-label="Expense tax" />
              </template>
              <template v-else>
                <UiTextField v-model="item.quantity" label="Quantity" compact data-field="quantity" inputmode="decimal" required aria-label="Item quantity" />
                <UiTextField v-model="item.price" label="Price" compact data-field="price" inputmode="decimal" required aria-label="Item price" />
              </template>
              <label class="block min-w-0 text-[.7rem] font-semibold">Line total<output class="block pt-[.9rem] text-[.82rem] wrap-anywhere" :title="preview.lines[index]?.error || undefined">{{ preview.lines[index]?.text }}</output></label>
              <UiButton compact class="mt-[21px]" data-remove :aria-label="item.kind === 'expense' ? 'Remove expense' : 'Remove item'" @click="removeItem(index)">x</UiButton>
            </div>
          </div>
        </div>
        <div class="mt-[22px] mb-[18px] grid grid-cols-2 gap-4 border-t border-divider pt-5">
          <UiTextField v-model="draft.taxRate" label="Tax rate (%)" name="taxRate" inputmode="decimal" required><span class="leading-normal text-muted">Regular items only</span></UiTextField>
          <UiTextarea v-model="draft.paymentMethod" label="Payment method" name="paymentMethod" maxlength="10000" placeholder="e.g. Interac e-Transfer&#10;Payment instructions"><span class="leading-normal text-muted">(optional)</span></UiTextarea>
        </div>
        <UiTextarea v-model="draft.memo" label="Memo" name="memo" maxlength="10000" placeholder="Payment instructions or a note to your client"><span class="leading-normal text-muted">(optional)</span></UiTextarea>
        <DocumentTotals :totals="preview.totals" total-label="Grand total" />
        <p id="calculation-error" class="mb-4 text-copy leading-normal text-muted" role="status">{{ preview.error }}</p>
        <p id="snapshot-note" class="mb-4 text-copy leading-normal text-muted" :hidden="!hasReceipts">Editing this invoice changes its current balance, but never changes existing receipt snapshots.</p>
        <div class="mt-[18px] flex flex-wrap gap-2">
          <UiButton variant="primary" type="submit">Save invoice</UiButton>
          <UiButton id="invoice-print" :disabled="!canPrint" @click="emit('print')">Print invoice</UiButton>
          <UiButton id="delete-invoice" variant="danger" :disabled="!canDelete" @click="emit('delete')">Delete</UiButton>
        </div>
      </fieldset>
      <p id="save-status" class="mt-[15px] text-[.8rem] leading-normal text-muted" role="status">{{ status }}</p>
    </form>
  </section>
</template>
