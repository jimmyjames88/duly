<script setup lang="ts">
import { nextTick, toRaw, useTemplateRef } from 'vue';
import { money, type InvoiceFields, type LineItem } from '../lib/documents';
import type { PreviewState } from '../lib/preview';

const draft = defineModel<InvoiceFields>({ required: true });
defineProps<{
  title: string;
  disabled: boolean;
  canDownload: boolean;
  canDelete: boolean;
  hasReceipts: boolean;
  status: string;
  preview: PreviewState;
}>();
const emit = defineEmits<{
  save: [];
  download: [];
  delete: [];
  error: [message: string];
}>();
const descriptions = useTemplateRef<HTMLTextAreaElement[]>('descriptions');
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
async function addItem(): Promise<void> {
  draft.value.items.push({ description: '', quantity: '1', price: '0' });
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
  <section class="panel" aria-labelledby="editor-title">
    <div class="panel-title"><h2 id="editor-title">{{ title }}</h2><span class="badge">CAD &middot; Letter</span></div>
    <form id="invoice-form" @submit.prevent="emit('save')">
      <fieldset id="invoice-controls" :disabled="disabled">
        <div class="grid three">
          <label>Invoice number<input v-model="draft.number" name="number" required maxlength="10000" placeholder="INV-001" /></label>
          <label>Invoice date<input v-model="draft.date" name="date" type="date" required /></label>
          <label>Due date<input v-model="draft.dueDate" name="dueDate" type="date" required /></label>
        </div>
        <div class="grid">
          <label>From<textarea v-model="draft.from" name="from" required maxlength="10000" placeholder="Business name&#10;Address&#10;Contact details"></textarea></label>
          <label>Bill to<textarea v-model="draft.billTo" name="billTo" required maxlength="10000" placeholder="Client name&#10;Address&#10;Contact details"></textarea></label>
        </div>
        <div class="section">
          <div class="section-heading"><h3>Line items</h3><button id="add-item" type="button" :disabled="draft.items.length >= 500" @click="addItem">+ Add item</button></div>
          <div id="items">
            <div v-for="(item, index) in draft.items" :key="rowKey(item)" class="item">
              <label>Description<textarea ref="descriptions" v-model="item.description" data-field="description" required maxlength="10000" aria-label="Item description"></textarea></label>
              <label>Quantity<input v-model="item.quantity" data-field="quantity" inputmode="decimal" required aria-label="Item quantity" /></label>
              <label>Price (CAD)<input v-model="item.price" data-field="price" inputmode="decimal" required aria-label="Item price" /></label>
              <label>Line total<output :title="preview.lines[index]?.error || undefined">{{ preview.lines[index]?.text }}</output></label>
              <button type="button" data-remove aria-label="Remove item" @click="removeItem(index)">x</button>
            </div>
          </div>
        </div>
        <div class="grid section">
          <label>Tax rate (%)<input v-model="draft.taxRate" name="taxRate" inputmode="decimal" required /></label>
          <label>Payment method <span class="muted">(optional)</span><textarea v-model="draft.paymentMethod" name="paymentMethod" maxlength="10000" placeholder="e.g. Interac e-Transfer&#10;Payment instructions"></textarea></label>
        </div>
        <label>Memo <span class="muted">(optional)</span><textarea v-model="draft.memo" name="memo" maxlength="10000" placeholder="Payment instructions or a note to your client"></textarea></label>
        <div class="totals">
          <div><span>Subtotal</span><strong id="subtotal">{{ preview.totals ? money(preview.totals.subtotal) : '--' }}</strong></div>
          <div><span>Tax</span><strong id="tax">{{ preview.totals ? money(preview.totals.tax) : '--' }}</strong></div>
          <div class="grand"><span>Grand total (CAD)</span><strong id="total">{{ preview.totals ? money(preview.totals.total) : '--' }}</strong></div>
        </div>
        <p id="calculation-error" class="hint" role="status">{{ preview.error }}</p>
        <p id="snapshot-note" class="hint" :hidden="!hasReceipts">Editing this invoice changes its current balance, but never changes existing receipt snapshots.</p>
        <div class="actions">
          <button class="primary" type="submit">Save invoice</button>
          <button id="invoice-pdf" type="button" :disabled="!canDownload" @click="emit('download')">Download PDF</button>
          <button id="delete-invoice" type="button" class="danger" :disabled="!canDelete" @click="emit('delete')">Delete</button>
        </div>
      </fieldset>
      <p id="save-status" role="status">{{ status }}</p>
    </form>
  </section>
</template>
