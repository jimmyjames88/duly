<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue';
import AppDialog from './components/AppDialog.vue';
import InvoiceEditor from './components/InvoiceEditor.vue';
import InvoicePreview from './components/InvoicePreview.vue';
import {
  balance, calculate, initialDefaults, money, newInvoice, readBackup, stable, today,
  type Backup, type Defaults, type Invoice, type InvoiceFields, type Receipt,
} from './lib/documents';
import { JSON_FILE, saveFile } from './lib/download';
import { uploadLogo } from './lib/logos';
import { calculatePreview } from './lib/preview';
import { openStorage, type DocumentStorage } from './lib/storage';

const data = shallowRef<Backup>({
  version: 1, invoices: [], receipts: [], defaults: { ...initialDefaults },
});
const selected = shallowRef<Invoice>();
const draft = ref<InvoiceFields>(newInvoice(initialDefaults));
const baseline = ref(stable(draft.value));
const defaultsDraft = ref<Defaults>({ ...initialDefaults });
const payment = ref({ number: '', date: today(), amount: '', method: '' });
const paymentBaseline = ref(stable(payment.value));
const search = ref('');
const incoming = shallowRef<Backup>();
const busy = ref(false);
const ready = ref(false);
const saveState = ref<'normal' | 'saving' | 'failed'>('normal');
const notice = ref('');
const noticeError = ref(false);
const defaultsOpen = ref(false);
const backupOpen = ref(false);
const defaultsError = ref('');
const backupError = ref('');
const storageStatus = ref('Opening local database...');
const persistenceManaged = ref(false);
const logoFile = useTemplateRef<HTMLInputElement>('logoFile');
const backupFile = useTemplateRef<HTMLInputElement>('backupFile');
let store: DocumentStorage | undefined;

const dirty = computed(() => stable(draft.value) !== baseline.value);
const paymentDirty = computed(() => stable(payment.value) !== paymentBaseline.value);
const disabled = computed(() => busy.value || !ready.value);
const canDownload = computed(() => !disabled.value && !!selected.value && !dirty.value && saveState.value !== 'failed');
const preview = computed(() => calculatePreview(draft.value));
const selectedReceipts = computed(() => data.value.receipts
  .filter((receipt) => receipt.invoiceId === selected.value?.id)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
const balanceBadge = computed(() => {
  if (!selected.value) return '';
  const current = data.value.invoices.find((invoice) => invoice.id === selected.value?.id);
  if (!current) throw new Error('The selected invoice no longer exists. Reload before continuing.');
  const outstanding = balance(current, selectedReceipts.value);
  return `${outstanding < 0 ? 'Credit' : 'Balance'}: ${money(Math.abs(outstanding))} CAD`;
});
const history = computed(() => data.value.invoices
  .filter((invoice) => `${invoice.number} ${invoice.billTo}`.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()))
  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  .map((invoice) => {
    const outstanding = balance(invoice, data.value.receipts.filter((receipt) => receipt.invoiceId === invoice.id));
    return {
      invoice,
      summary: `${money(calculate(invoice.items, invoice.taxRate).total)} CAD | ${outstanding < 0 ? 'Credit' : 'Balance'} ${money(Math.abs(outstanding))}`,
    };
  }));
const saveStatus = computed(() => saveState.value === 'saving' ? 'Saving...' :
  saveState.value === 'failed' ? 'Save failed. Your edits are still here; correct the error and retry.' :
  dirty.value ? 'Unsaved changes. Save before downloading or recording a payment.' :
  selected.value ? (persistenceManaged.value ? 'Saved on this device.' : 'Saved locally in this browser.') : 'Unsaved draft. Fill in the details and save.');

watch(draft, () => {
  if (saveState.value === 'failed') saveState.value = 'normal';
}, { deep: true, flush: 'sync' });

function database(): DocumentStorage {
  if (!store) throw new Error('The local database is not available. Reload and try again.');
  return store;
}
function message(value: string, error = false): void {
  notice.value = value;
  noticeError.value = error;
}
function showError(detail: string): void {
  message(detail, true);
  if (backupOpen.value) backupError.value = detail;
  if (defaultsOpen.value) defaultsError.value = detail;
}
async function run(action: () => Promise<void>, saving = false): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  if (saving) saveState.value = 'saving';
  message('');
  backupError.value = '';
  defaultsError.value = '';
  try { await action(); }
  catch (error) {
    if (saving) saveState.value = 'failed';
    showError(error instanceof Error ? error.message : String(error));
  } finally { busy.value = false; }
}
function resetPayment(): void {
  payment.value = { number: '', date: today(), amount: '', method: '' };
  paymentBaseline.value = stable(payment.value);
}
function openInvoice(invoice?: Invoice, resetReceipt = true): void {
  selected.value = invoice ? structuredClone(invoice) : undefined;
  draft.value = invoice ? {
    number: invoice.number, date: invoice.date, dueDate: invoice.dueDate,
    from: invoice.from, billTo: invoice.billTo, taxRate: invoice.taxRate,
    paymentMethod: invoice.paymentMethod, memo: invoice.memo,
    items: structuredClone(invoice.items),
    ...(invoice.logo ? { logo: structuredClone(invoice.logo) } : {}),
  } : newInvoice(data.value.defaults);
  baseline.value = stable(draft.value);
  saveState.value = 'normal';
  if (resetReceipt) resetPayment();
}
function discardEdits(): boolean {
  return !(dirty.value || paymentDirty.value) || confirm('Discard the unsaved invoice or payment details?');
}
async function refresh(): Promise<void> {
  const latest = await database().all();
  if (selected.value && !latest.invoices.some((invoice) => invoice.id === selected.value?.id)) {
    throw new Error('The selected invoice no longer exists. Reload before continuing.');
  }
  data.value = latest;
}
function selectInvoice(id?: string): void {
  if (!discardEdits()) return;
  void run(async () => {
    await refresh();
    const current = id ? data.value.invoices.find((invoice) => invoice.id === id) : undefined;
    if (id && !current) throw new Error('That invoice was removed in another tab. Select another invoice.');
    openInvoice(current);
  });
}
function saveInvoice(): void {
  void run(async () => {
    // Vue's model is reactive; IndexedDB needs a plain, cloneable snapshot.
    const record = await database().save(structuredClone(toRaw(draft.value)), selected.value?.id, selected.value?.updatedAt);
    data.value = await database().all();
    openInvoice(record, false);
    message('Invoice saved locally.');
  }, true);
}
function downloadInvoice(): void {
  void run(async () => {
    const saved = selected.value;
    if (!saved || dirty.value) throw new Error('Save invoice changes before downloading.');
    const current = (await database().all()).invoices.find((invoice) => invoice.id === saved.id);
    if (!current || current.updatedAt !== saved.updatedAt) {
      throw new Error('This invoice changed in another tab. Select it again from the list before downloading.');
    }
    await (await import('./lib/pdf')).downloadInvoice(current) ?
      message('Invoice PDF download requested.') : message('Invoice PDF export cancelled.');
  });
}
function deleteInvoice(): void {
  const invoice = selected.value;
  if (!invoice) { showError('Select an invoice before deleting.'); return; }
  if (!confirm(`Delete invoice ${invoice.number} and any unsaved edits? Invoices with receipts cannot be deleted.`)) return;
  void run(async () => {
    await database().deleteInvoice(invoice.id);
    selected.value = undefined;
    await refresh();
    openInvoice();
    message('Invoice deleted.');
  });
}
function recordPayment(): void {
  void run(async () => {
    if (!selected.value || dirty.value) throw new Error('Save the invoice before recording a payment.');
    await database().createReceipt(selected.value, structuredClone(toRaw(payment.value)));
    resetPayment();
    await refresh();
    message('Payment recorded. Its receipt snapshot is saved.');
  });
}
function downloadReceipt(id: string): void {
  void run(async () => {
    const receipt = (await database().all()).receipts.find((record) => record.id === id);
    if (!receipt) throw new Error('That receipt was removed. Reload the invoice.');
    await (await import('./lib/pdf')).downloadReceipt(receipt) ?
      message('Receipt PDF download requested.') : message('Receipt PDF export cancelled.');
  });
}
function deleteReceipt(receipt: Receipt): void {
  if (!confirm(`Delete receipt ${receipt.number}? This changes the current balance but does not invalidate downloaded PDFs. Create a new receipt to correct a payment.`)) return;
  void run(async () => {
    await database().deleteReceipt(receipt.id);
    await refresh();
    message('Receipt deleted. Previously downloaded PDFs are unchanged.');
  });
}
function openDefaults(): void {
  void run(async () => {
    await refresh();
    defaultsDraft.value = structuredClone(data.value.defaults);
    if (logoFile.value) logoFile.value.value = '';
    defaultsOpen.value = true;
  });
}
function saveDefaults(): void {
  void run(async () => {
    await database().saveDefaults(structuredClone(toRaw(defaultsDraft.value)));
    await refresh();
    defaultsOpen.value = false;
    message('Defaults saved. They apply only to new invoices.');
  });
}
function changeLogo(): void {
  const file = logoFile.value?.files?.[0];
  if (!file) return;
  void run(async () => { defaultsDraft.value.logo = await uploadLogo(file); });
}
function removeLogo(): void {
  delete defaultsDraft.value.logo;
  if (logoFile.value) logoFile.value.value = '';
}
function logoError(): void {
  showError('The stored logo could not be displayed. Upload a valid PNG or JPEG in Business defaults.');
}
function downloadBackup(backup: Backup, prefix = 'invoice-maker-backup'): Promise<boolean> {
  const bytes = new TextEncoder().encode(JSON.stringify(backup, null, 2));
  return saveFile(bytes, `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, JSON_FILE);
}
function openBackup(): void {
  message('');
  backupError.value = '';
  backupOpen.value = true;
}
function exportBackup(): void {
  void run(async () => {
    message(await downloadBackup(await database().all()) ?
      'Backup download requested. Keep the downloaded file somewhere secure.' :
      'Backup export cancelled.');
  });
}
function changeBackup(): void {
  const file = backupFile.value?.files?.[0];
  incoming.value = undefined;
  if (!file) return;
  void run(async () => {
    if (file.size > 25 * 1024 * 1024) throw new Error('Backup is too large. The maximum is 25 MB.');
    incoming.value = readBackup(JSON.parse(await file.text()));
  });
}
function restoreBackup(mode: 'merge' | 'replace'): void {
  const backup = incoming.value;
  if (!backup) { showError('Upload a valid JSON backup before restoring.'); return; }
  if (!discardEdits()) return;
  if (mode === 'merge' && !confirm('Merge this backup? Conflicts will cancel the entire import.')) return;
  void run(async () => {
    let expectedLocal: string | undefined;
    if (mode === 'replace') {
      const before = await database().all();
      if (!await downloadBackup(before, 'invoice-maker-pre-restore')) {
        throw new Error('The pre-restore backup was cancelled. Nothing was replaced.');
      }
      if (!confirm('A pre-restore backup download was requested. Confirm that you have saved that file before continuing.\n\nReplace ALL local invoices, receipts, and defaults with this backup?')) return;
      expectedLocal = stable(before);
    }
    await database().restore(backup, mode, expectedLocal);
    selected.value = undefined;
    await refresh();
    openInvoice();
    backupOpen.value = false;
    message(mode === 'merge' ? 'Backup merged successfully.' : 'All local records replaced. Keep your pre-restore backup.');
  });
}
async function persistenceStatus(): Promise<void> {
  const label = store?.persistenceLabel?.();
  if (label) {
    persistenceManaged.value = true;
    storageStatus.value = label;
    return;
  }
  if (!navigator.storage?.persisted) {
    storageStatus.value = 'Persistent-storage status is not supported here. Back up regularly.';
    return;
  }
  storageStatus.value = await navigator.storage.persisted() ?
    'Persistent storage granted. Backups are still essential.' :
    'Best-effort storage. Use Protect local storage to request persistence.';
}
function requestPersistence(): void {
  void run(async () => {
    if (!navigator.storage?.persist) throw new Error('This browser does not support requesting persistent storage.');
    const granted = await navigator.storage.persist();
    await persistenceStatus();
    message(granted ? 'Persistent storage granted. It does not protect against clearing site data or losing your device.' :
      'The browser did not grant persistent storage. Your records are saved, but regular backups remain essential.');
  });
}
function beforeUnload(event: BeforeUnloadEvent): void {
  if (dirty.value || paymentDirty.value) event.preventDefault();
}
function storageError(event: Event): void {
  ready.value = false;
  showError(event instanceof CustomEvent && typeof event.detail === 'string' ? event.detail : 'Database error. Reload the app.');
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  window.addEventListener('storage-error', storageError);
  void run(async () => {
    if (!window.isSecureContext || !crypto.randomUUID) {
      throw new Error('Open this app over HTTPS or localhost in a modern browser to use local document storage.');
    }
    store = await openStorage();
    data.value = await store.all();
    ready.value = true;
    openInvoice();
    await persistenceStatus();
  });
});
onUnmounted(() => {
  window.removeEventListener('beforeunload', beforeUnload);
  window.removeEventListener('storage-error', storageError);
  store?.close();
});
</script>

<template>
  <div class="app">
    <aside class="sidebar">
      <div class="brand"><span class="brand-mark" aria-hidden="true">IM</span> Invoice Maker</div>
      <div class="sidebar-heading"><span class="eyebrow">Your invoices</span><span id="invoice-count" class="count">{{ data.invoices.length }}</span></div>
      <label>Search invoices<input id="search" v-model="search" type="search" placeholder="Number or client" /></label>
      <div id="history" class="history" aria-label="Saved invoices">
        <button v-for="entry in history" :key="entry.invoice.id" type="button" :class="{ active: entry.invoice.id === selected?.id }"
          :aria-pressed="entry.invoice.id === selected?.id" :disabled="disabled" @click="selectInvoice(entry.invoice.id)">
          <strong>{{ entry.invoice.number }}</strong><small>{{ entry.invoice.billTo.split('\n')[0] }}</small><small>{{ entry.summary }}</small>
        </button>
        <p v-if="!history.length" class="hint">{{ data.invoices.length ? 'No matching invoices.' : 'Your saved invoices will appear here.' }}</p>
      </div>
      <div class="sidebar-tools">
        <button id="open-defaults" :disabled="disabled" @click="openDefaults">Business defaults</button>
        <button id="open-backup" :disabled="disabled" @click="openBackup">Backup &amp; restore</button>
        <button v-if="!persistenceManaged" id="request-persistence" :disabled="disabled" @click="requestPersistence">Protect local storage</button>
      </div>
      <p id="storage-status" class="muted">{{ storageStatus }}</p>
      <div v-if="!persistenceManaged" class="storage-warning" role="note" aria-label="Browser storage warning">
        <span class="storage-warning-icon" aria-hidden="true">!</span>
        <p>Stored on this browser only. Download backups regularly; browser storage is not a permanent archive.</p>
      </div>
    </aside>
    <main>
      <header class="topbar">
        <div><p class="eyebrow">Simple paperwork, kept local</p><h1>Your invoice workspace</h1><p class="muted">Create invoices. Record payments. Download PDFs.</p></div>
        <button id="new-invoice" :disabled="disabled" @click="selectInvoice()">+ New invoice</button>
      </header>
      <div id="notice" role="status" aria-live="polite" :hidden="!notice" :class="{ error: noticeError }">{{ notice }}</div>
      <div class="workspace">
        <div>
          <InvoiceEditor v-model="draft" :title="selected ? `Invoice ${selected.number}` : 'New invoice'"
            :disabled="disabled" :can-download="canDownload" :can-delete="!disabled && !!selected"
            :has-receipts="!!selectedReceipts.length" :status="saveStatus" :preview="preview"
            @save="saveInvoice" @download="downloadInvoice" @delete="deleteInvoice" @error="showError" />
          <section id="receipt-section" class="panel receipt-section" aria-labelledby="receipts-title" :hidden="!selected">
            <div class="panel-title"><h2 id="receipts-title">Payments &amp; receipts</h2><span id="balance-badge" class="badge">{{ balanceBadge }}</span></div>
            <p class="hint">Record payments manually. Overpayments appear as credit. Save invoice changes before recording a payment.</p>
            <div id="receipt-history">
              <p v-if="!selectedReceipts.length" class="hint">No payments recorded yet.</p>
              <div v-for="receipt in selectedReceipts" :key="receipt.id" class="receipt-card">
                <div>
                  <strong>{{ receipt.number }} | {{ money(receipt.amount) }} CAD</strong>
                  <p class="muted">{{ receipt.date }} | {{ receipt.method }} | Invoice {{ receipt.snapshot.number }}</p>
                  <p class="hint">{{ receipt.balanceAfter < 0 ? 'Credit' : 'Balance' }} after payment: {{ money(Math.abs(receipt.balanceAfter)) }} CAD</p>
                </div>
                <div class="actions">
                  <button :aria-label="`Download receipt ${receipt.number} PDF`" :disabled="disabled" @click="downloadReceipt(receipt.id)">PDF</button>
                  <button class="danger" :aria-label="`Delete receipt ${receipt.number}`" :disabled="disabled" @click="deleteReceipt(receipt)">Delete</button>
                </div>
              </div>
            </div>
            <form id="receipt-form" class="section" @submit.prevent="recordPayment">
              <fieldset id="receipt-controls" :disabled="disabled || !selected || dirty">
                <div class="grid">
                  <label>Receipt number<input v-model="payment.number" name="receiptNumber" required maxlength="10000" placeholder="REC-001" /></label>
                  <label>Payment date<input v-model="payment.date" name="paymentDate" type="date" required /></label>
                  <label>Amount received (CAD)<input v-model="payment.amount" name="amount" inputmode="decimal" required placeholder="0.00" /></label>
                  <label>Payment method<textarea v-model="payment.method" name="method" required maxlength="10000" placeholder="e.g. Cash&#10;Payment details"></textarea></label>
                </div>
                <button class="primary" type="submit">Record payment</button>
              </fieldset>
            </form>
            <p class="hint section">Receipts cannot be edited. To correct one, delete it and create a new receipt. Deleting a record does not invalidate previously downloaded PDFs.</p>
          </section>
        </div>
        <InvoicePreview :draft="draft" :preview="preview" :unsaved="dirty || !selected" @logo-error="logoError" />
      </div>
    </main>
  </div>
  <AppDialog id="defaults-dialog" v-model:open="defaultsOpen" label="Business defaults">
    <button type="button" class="close" aria-label="Close defaults" @click="defaultsOpen = false">x</button>
    <h2>Business defaults</h2>
    <p class="muted">Used only for new invoices. Existing documents stay unchanged.</p>
    <form id="defaults-form" @submit.prevent="saveDefaults">
      <fieldset id="defaults-controls" :disabled="disabled">
        <label>Default From<textarea v-model="defaultsDraft.from" name="defaultFrom" maxlength="10000"></textarea></label>
        <label class="section">Default tax rate (%)<input v-model="defaultsDraft.taxRate" name="defaultTax" inputmode="decimal" required /></label>
        <label class="section">Default payment method<textarea v-model="defaultsDraft.paymentMethod" name="defaultPaymentMethod" maxlength="10000" placeholder="Payment method and instructions"></textarea></label>
        <label class="section">Default memo<textarea v-model="defaultsDraft.memo" name="defaultMemo" maxlength="10000" placeholder="A note for your clients"></textarea></label>
        <div class="section">
          <label>Business logo<input id="logo-file" ref="logoFile" type="file" accept="image/png,image/jpeg" @change="changeLogo" /></label>
          <p class="hint">PNG or JPEG, up to 2 MB. Logos are resized to at most 1024 pixels and stored locally as PNG (up to 512 KB). New invoices and their receipts include the logo; existing documents stay unchanged.</p>
          <img id="defaults-logo" class="document-logo" alt="Business logo preview" :hidden="!defaultsDraft.logo" :src="defaultsDraft.logo?.data" @error="logoError" />
          <button id="remove-logo" type="button" :disabled="!defaultsDraft.logo" @click="removeLogo">Remove logo</button>
        </div>
        <div class="actions"><button type="submit" class="primary">Save defaults</button></div>
      </fieldset>
    </form>
    <p id="defaults-error" class="dialog-message" role="alert">{{ defaultsError }}</p>
  </AppDialog>
  <AppDialog id="backup-dialog" v-model:open="backupOpen" label="Backup and restore">
    <button type="button" class="close" aria-label="Close backup" @click="backupOpen = false">x</button>
    <h2>Backup &amp; restore</h2>
    <p class="muted">JSON backups preserve editable invoices, receipts, and defaults. They contain readable document data: keep them somewhere secure. PDFs alone cannot restore editable records.</p>
    <button id="export-backup" :disabled="disabled" @click="exportBackup">Download JSON backup</button>
    <div class="section">
      <label>Upload a JSON backup<input id="backup-file" ref="backupFile" type="file" accept=".json,application/json" :disabled="disabled" @change="changeBackup" /></label>
      <p class="hint">Up to 25 MB. The entire file is validated before any records change.</p>
      <div id="restore-options" :hidden="!incoming">
        <p id="backup-summary">{{ incoming ? `${incoming.invoices.length} invoices and ${incoming.receipts.length} receipts, plus business defaults.` : '' }}</p>
        <p class="hint">Merge adds new records and skips identical ones. Any ID, number, or defaults conflict blocks the entire merge. Replace removes all current records after a pre-restore backup and confirmation.</p>
        <div class="actions">
          <button id="merge-backup" :disabled="disabled || !incoming" @click="restoreBackup('merge')">Merge</button>
          <button id="replace-backup" class="danger" :disabled="disabled || !incoming" @click="restoreBackup('replace')">Replace all records</button>
        </div>
      </div>
    </div>
    <p id="backup-error" class="dialog-message" role="alert">{{ backupError }}</p>
  </AppDialog>
</template>
