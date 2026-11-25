<script setup lang="ts">
import { money, type InvoiceFields } from '../lib/documents';
import type { PreviewState } from '../lib/preview';

defineProps<{ draft: InvoiceFields; preview: PreviewState; unsaved: boolean }>();
const emit = defineEmits<{ logoError: [] }>();
</script>

<template>
  <section class="preview-area" aria-labelledby="preview-heading">
    <div class="preview-label"><h2 id="preview-heading">Live preview</h2><span id="preview-state" class="eyebrow">{{ unsaved ? 'Unsaved draft' : 'Saved invoice' }}</span></div>
    <div class="paper">
      <div class="document-header">
        <h2>INVOICE</h2>
        <img id="preview-logo" class="document-logo" alt="Business logo" :hidden="!draft.logo" :src="draft.logo?.data" @error="emit('logoError')" />
      </div>
      <p id="preview-number" class="muted">{{ draft.number || 'New invoice' }}</p>
      <p id="preview-dates" class="muted">Date: {{ draft.date }} | Due: {{ draft.dueDate }} | CAD</p>
      <div class="parties">
        <div><span class="eyebrow">From</span><pre id="preview-from">{{ draft.from }}</pre></div>
        <div><span class="eyebrow">Bill to</span><pre id="preview-billTo">{{ draft.billTo }}</pre></div>
      </div>
      <table aria-label="Preview line items">
        <thead><tr><th>Description</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
        <tbody id="preview-items">
          <tr v-for="(item, index) in draft.items" :key="index">
            <td>{{ item.description || 'Item description' }}</td><td>{{ item.quantity }}</td><td>{{ item.price }}</td>
            <td :title="preview.lines[index]?.error || undefined">{{ preview.lines[index]?.text }}</td>
          </tr>
        </tbody>
      </table>
      <div class="totals">
        <div><span>Subtotal</span><strong id="preview-subtotal">{{ preview.totals ? money(preview.totals.subtotal) : '--' }}</strong></div>
        <div><span id="preview-tax-label">Tax ({{ draft.taxRate || '0' }}%)</span><strong id="preview-tax">{{ preview.totals ? money(preview.totals.tax) : '--' }}</strong></div>
        <div class="grand"><span>Total (CAD)</span><strong id="preview-total">{{ preview.totals ? money(preview.totals.total) : '--' }}</strong></div>
      </div>
      <p id="preview-method" class="muted">{{ draft.paymentMethod ? `Payment method: ${draft.paymentMethod}` : '' }}</p>
      <pre id="preview-memo">{{ draft.memo }}</pre>
    </div>
    <p class="footer-note">Letter PDF &middot; Selectable text &middot; No data sent to a server<br />Preview is illustrative; PDF pagination adapts to your content.</p>
  </section>
</template>
