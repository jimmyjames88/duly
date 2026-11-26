<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue';
import AppDialog from './components/AppDialog.vue';
import PanelHeading from './components/PanelHeading.vue';
import UiButton from './components/UiButton.vue';
import UiTextarea from './components/UiTextarea.vue';
import UiTextField from './components/UiTextField.vue';
import InvoiceEditor from './components/InvoiceEditor.vue';
import DocumentPreview from './components/DocumentPreview.vue';
import {
  balance, calculate, initialDefaults, money, newInvoice, readBackup, stable, today,
  type Backup, type Defaults, type DefaultsSource, type Invoice, type InvoiceFields, type Receipt,
} from './lib/documents';
import { JSON_FILE, saveFile } from './lib/download';
import { isTauri } from './lib/host';
import { uploadLogo } from './lib/logos';
import { calculatePreview } from './lib/preview';
import { openStorage, type DocumentStorage } from './lib/storage';

const data = shallowRef<Backup>({
  version: 1, invoices: [], receipts: [], defaults: { ...initialDefaults },
});
const selected = shallowRef<Invoice>();
const activeReceipt = shallowRef<Receipt>();
const draft = ref<InvoiceFields>(newInvoice(initialDefaults));
const baseline = ref(stable(draft.value));
const defaultsDraft = ref<Defaults>({ ...initialDefaults });
const payment = ref({ number: '', date: today(), amount: '', method: '' });
const paymentBaseline = ref(stable(payment.value));
const search = ref('');
const incoming = shallowRef<Backup>();
const uploadedAgainst = shallowRef<Defaults>();
const defaultsSource = ref<DefaultsSource>();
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
const fileInput = 'my-[.7rem] w-full rounded-md border border-field bg-white px-3 py-[.65rem] text-ink focus:outline-3 focus:outline-offset-2 focus:outline-focus file:[all:revert]';
const eyebrow = 'text-eyebrow font-bold tracking-[.14em] text-muted uppercase';
let store: DocumentStorage | undefined;

const dirty = computed(() => stable(draft.value) !== baseline.value);
const paymentDirty = computed(() => stable(payment.value) !== paymentBaseline.value);
const disabled = computed(() => busy.value || !ready.value);
const invoicePrintable = computed(() => ready.value && !!selected.value && !dirty.value && saveState.value === 'normal');
const preview = computed(() => calculatePreview(draft.value));
const defaultsConflict = computed(() => !!incoming.value && !!uploadedAgainst.value &&
  stable(incoming.value.defaults) !== stable(uploadedAgainst.value));
const defaultsOptions = computed(() => [
  { source: 'local', label: 'Keep current defaults', values: uploadedAgainst.value },
  { source: 'backup', label: 'Use backup defaults', values: incoming.value?.defaults },
] as const);
const selectedReceipts = computed(() => data.value.receipts
  .filter((receipt) => receipt.invoiceId === selected.value?.id)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
const balanceBadge = computed(() => {
  if (!selected.value) return '';
  const current = data.value.invoices.find((invoice) => invoice.id === selected.value?.id);
  if (!current) throw new Error('The selected invoice no longer exists. Reload before continuing.');
  const outstanding = balance(current, selectedReceipts.value);
  return `${outstanding < 0 ? 'Credit' : 'Balance'}: ${money(Math.abs(outstanding))}`;
});
const history = computed(() => data.value.invoices
  .filter((invoice) => `${invoice.number} ${invoice.billTo}`.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()))
  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  .map((invoice) => {
    const outstanding = balance(invoice, data.value.receipts.filter((receipt) => receipt.invoiceId === invoice.id));
    return {
      invoice,
      summary: `${money(calculate(invoice.items, invoice.taxRate).total)} | ${outstanding < 0 ? 'Credit' : 'Balance'} ${money(Math.abs(outstanding))}`,
    };
  }));
const saveStatus = computed(() => saveState.value === 'saving' ? 'Saving...' :
  saveState.value === 'failed' ? 'Save failed. Your edits are still here; correct the error and retry.' :
  dirty.value ? 'Unsaved changes. Save before printing or recording a payment.' :
  selected.value ? (persistenceManaged.value ? 'Saved on this device.' : 'Saved locally in this browser.') : 'Unsaved draft. Fill in the details and save.');

watch(draft, () => {
  activeReceipt.value = undefined;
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
async function printPreview(): Promise<void> {
  if (isTauri() && /Android/i.test(navigator.userAgent)) {
    throw new Error('Printing is not available in the Android app. Transfer a JSON backup to Duly in a browser to print.');
  }
  if (typeof window.print !== 'function') throw new Error('Printing is not available in this browser or webview.');
  await nextTick();
  const logo = document.querySelector<HTMLImageElement>('#preview-logo');
  if (logo) await logo.decode();
  window.print();
}
function printInvoice(): void {
  void run(async () => {
    const saved = selected.value;
    if (!saved || !invoicePrintable.value) throw new Error('Save invoice changes before printing.');
    const current = (await database().all()).invoices.find((invoice) => invoice.id === saved.id);
    if (!current || stable(current) !== stable(saved)) {
      throw new Error('This invoice changed in another tab. Select it again from the list before printing.');
    }
    activeReceipt.value = undefined;
    await printPreview();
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
async function showReceipt(receipt?: Receipt): Promise<void> {
  activeReceipt.value = receipt;
  await nextTick();
  document.getElementById('preview-heading')?.focus();
}
function printReceipt(): void {
  void run(async () => {
    const receipt = activeReceipt.value;
    if (!receipt) throw new Error('Open a receipt preview before printing.');
    const current = (await database().all()).receipts.find((record) => record.id === receipt.id);
    if (!current || stable(current) !== stable(receipt)) {
      throw new Error('This receipt changed or was removed. Select the invoice again before printing.');
    }
    await printPreview();
  });
}
function deleteReceipt(receipt: Receipt): void {
  if (!confirm(`Delete receipt ${receipt.number}? This changes the current balance but not existing copies. Create a new receipt to correct a payment.`)) return;
  void run(async () => {
    await database().deleteReceipt(receipt.id);
    if (activeReceipt.value?.id === receipt.id) activeReceipt.value = undefined;
    await refresh();
    message('Receipt deleted. Existing copies are unchanged.');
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
  clearBackupUpload();
  backupOpen.value = true;
}
function exportBackup(): void {
  void run(async () => {
    message(await downloadBackup(await database().all()) ?
      'Backup download requested. Keep the downloaded file somewhere secure.' :
      'Backup export cancelled.');
  });
}
function clearBackupUpload(): void {
  incoming.value = undefined;
  uploadedAgainst.value = undefined;
  defaultsSource.value = undefined;
  if (backupFile.value) backupFile.value.value = '';
}
function changeBackup(): void {
  const file = backupFile.value?.files?.[0];
  incoming.value = undefined;
  uploadedAgainst.value = undefined;
  defaultsSource.value = undefined;
  if (!file) return;
  void run(async () => {
    if (file.size > 25 * 1024 * 1024) throw new Error('Backup is too large. The maximum is 25 MB.');
    const backup = readBackup(JSON.parse(await file.text()));
    uploadedAgainst.value = (await database().all()).defaults;
    incoming.value = backup;
  });
}
function restoreBackup(mode: 'merge' | 'replace'): void {
  const backup = incoming.value;
  const expected = uploadedAgainst.value;
  const source = defaultsSource.value;
  if (!backup || !expected) { showError('Upload a valid JSON backup before restoring.'); return; }
  if (defaultsConflict.value && !source) { showError('Choose which defaults to use before importing.'); return; }
  if (!discardEdits()) return;
  if (mode === 'merge' && !confirm('Merge this backup? Conflicts will cancel the entire import.')) return;
  void run(async () => {
    let expectedLocal: string | undefined;
    if (mode === 'replace') {
      const before = await database().all();
      if (!await downloadBackup(before, 'invoice-maker-pre-restore')) {
        throw new Error('The pre-restore backup was cancelled. Nothing was replaced.');
      }
      const defaultsAction = source === 'local' ? 'Keep your current business defaults.' : 'Use the business defaults from the backup.';
      if (!confirm(`A pre-restore backup download was requested. Confirm that you have saved that file before continuing.\n\nReplace ALL local invoices and receipts with this backup? ${defaultsAction}`)) return;
      expectedLocal = stable(before);
    }
    await database().restore(backup, mode, expectedLocal, { expected, source });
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
  <div class="grid min-h-screen grid-cols-[265px_minmax(0,1fr)] [@media_screen_and_(max-width:700px)]:grid-cols-1 print:block print:min-h-0">
    <aside class="border-r border-line bg-[#eeeee7] px-5 py-7 [@media_screen_and_(max-width:700px)]:border-r-0 [@media_screen_and_(max-width:700px)]:border-b [@media_screen_and_(max-width:700px)]:p-[18px] print:hidden">
      <div class="mb-[34px] [@media_screen_and_(max-width:700px)]:mb-[18px]"><img class="h-auto w-full max-w-[225px]" src="/duly-logo.png" alt="Duly" /></div>
      <div class="mb-3 flex items-center justify-between"><span :class="eyebrow">Your invoices</span><span id="invoice-count" class="rounded-[5px] bg-[#dce3d5] px-[7px] py-[3px] text-[.75rem]">{{ data.invoices.length }}</span></div>
      <UiTextField id="search" v-model="search" label="Search invoices" type="search" placeholder="Number or client" />
      <div id="history" class="mt-[15px] mb-7 grid max-h-[55vh] gap-[7px] overflow-auto [@media_screen_and_(max-width:700px)]:mb-[15px] [@media_screen_and_(max-width:700px)]:max-h-[180px]" aria-label="Saved invoices">
        <UiButton v-for="entry in history" :key="entry.invoice.id" variant="history" class="grid gap-[5px] wrap-anywhere"
          :aria-pressed="entry.invoice.id === selected?.id" :disabled="disabled" @click="selectInvoice(entry.invoice.id)">
          <strong>{{ entry.invoice.number }}</strong><small class="font-normal text-muted">{{ entry.invoice.billTo.split('\n')[0] }}</small><small class="font-normal text-muted">{{ entry.summary }}</small>
        </UiButton>
        <p v-if="!history.length" class="mb-4 text-copy leading-normal text-muted">{{ data.invoices.length ? 'No matching invoices.' : 'Your saved invoices will appear here.' }}</p>
      </div>
      <div class="grid gap-2 border-t border-[#d6ddcf] pt-5 [@media_screen_and_(max-width:700px)]:grid-cols-2">
        <UiButton id="open-defaults" variant="plain" :disabled="disabled" @click="openDefaults">Business defaults</UiButton>
        <UiButton id="open-backup" variant="plain" :disabled="disabled" @click="openBackup">Backup &amp; restore</UiButton>
        <UiButton v-if="!persistenceManaged" id="request-persistence" variant="plain" :disabled="disabled" @click="requestPersistence">Protect local storage</UiButton>
      </div>
      <p id="storage-status" class="mt-3.5 mb-4 text-[.75rem] leading-normal text-muted">{{ storageStatus }}</p>
      <div v-if="!persistenceManaged" class="grid grid-cols-[20px_minmax(0,1fr)] gap-2.5 rounded-lg border border-[#e4c779] bg-[#fff4d8] p-3 text-[#76551a]" role="note" aria-label="Browser storage warning">
        <span class="grid size-5 place-items-center rounded-full bg-[#edcb76] font-bold" aria-hidden="true">!</span>
        <p class="text-copy leading-normal">Stored on this browser only. Download backups regularly; browser storage is not a permanent archive.</p>
      </div>
    </aside>
    <main class="w-full max-w-[1560px] px-9 py-[30px] [@media_screen_and_(max-width:1150px)]:px-5 [@media_screen_and_(max-width:1150px)]:py-[25px] [@media_screen_and_(max-width:700px)]:px-3.5 [@media_screen_and_(max-width:700px)]:py-[22px] print:w-auto print:max-w-none print:p-0">
      <header class="mb-[22px] flex items-center justify-between gap-3 print:hidden">
        <div><p :class="eyebrow" class="leading-normal">Simple paperwork, kept local</p><h1 class="mb-[.3rem] text-[1.55rem] font-bold tracking-[-.04em]">Your invoice workspace</h1><p class="text-copy leading-normal text-muted">Create invoices. Record payments. Print or save as PDF.</p></div>
        <UiButton id="new-invoice" :disabled="disabled" @click="selectInvoice()">+ New invoice</UiButton>
      </header>
      <div id="notice" role="status" aria-live="polite" :hidden="!notice" class="mb-[18px] rounded-[7px] border px-[15px] py-3 wrap-anywhere print:hidden"
        :class="noticeError ? 'border-[#e8c8c8] bg-[#fff0ee] text-[#9b2929]' : 'border-[#cbdcca] bg-[#eaf2e5]'">{{ notice }}</div>
      <div class="grid grid-cols-[minmax(0,1.15fr)_minmax(300px,1fr)] items-start gap-6 [@media_screen_and_(max-width:1150px)]:grid-cols-1 print:block">
        <div class="print:hidden">
          <InvoiceEditor v-model="draft" :title="selected ? `Invoice ${selected.number}` : 'New invoice'"
            :disabled="disabled" :can-print="invoicePrintable" :can-delete="!disabled && !!selected"
            :has-receipts="!!selectedReceipts.length" :status="saveStatus" :preview="preview"
            @save="saveInvoice" @print="printInvoice" @delete="deleteInvoice" @error="showError" />
          <section id="receipt-section" class="mt-[22px] rounded-xl border border-line bg-white p-6 [@media_screen_and_(max-width:700px)]:px-3.5 [@media_screen_and_(max-width:700px)]:py-[18px]" aria-labelledby="receipts-title" :hidden="!selected">
            <PanelHeading heading-id="receipts-title" title="Payments &amp; receipts" badge-id="balance-badge" :badge="balanceBadge" />
            <p class="mb-4 text-copy leading-normal text-muted">Record payments manually. Overpayments appear as credit. Save invoice changes before recording a payment.</p>
            <div id="receipt-history">
              <p v-if="!selectedReceipts.length" class="mb-4 text-copy leading-normal text-muted">No payments recorded yet.</p>
              <div v-for="receipt in selectedReceipts" :key="receipt.id" data-receipt-row class="flex justify-between gap-2.5 border-t border-line py-[15px] [@media_screen_and_(max-width:700px)]:flex-col">
                <div>
                  <strong class="wrap-anywhere">{{ receipt.number }} | {{ money(receipt.amount) }}</strong>
                  <p class="my-1 text-copy leading-normal whitespace-pre-wrap text-muted">{{ receipt.date }} | {{ receipt.method }} | Invoice {{ receipt.snapshot.number }}</p>
                  <p class="my-1 text-copy leading-normal text-muted">{{ receipt.balanceAfter < 0 ? 'Credit' : 'Balance' }} after payment: {{ money(Math.abs(receipt.balanceAfter)) }}</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <UiButton :aria-label="`View receipt ${receipt.number}`" :disabled="disabled" @click="showReceipt(receipt)">View receipt</UiButton>
                  <UiButton variant="danger" :aria-label="`Delete receipt ${receipt.number}`" :disabled="disabled" @click="deleteReceipt(receipt)">Delete</UiButton>
                </div>
              </div>
            </div>
            <form id="receipt-form" class="mt-[22px] border-t border-divider pt-5" @submit.prevent="recordPayment">
              <fieldset id="receipt-controls" class="min-w-0" :disabled="disabled || !selected || dirty">
                <div class="mb-[18px] grid grid-cols-2 gap-4">
                  <UiTextField v-model="payment.number" label="Receipt number" name="receiptNumber" required maxlength="10000" placeholder="REC-001" />
                  <UiTextField v-model="payment.date" label="Payment date" name="paymentDate" type="date" required />
                  <UiTextField v-model="payment.amount" label="Amount received" name="amount" inputmode="decimal" required placeholder="0.00" />
                  <UiTextarea v-model="payment.method" label="Payment method" name="method" required maxlength="10000" placeholder="e.g. Cash&#10;Payment details" />
                </div>
                <UiButton variant="primary" type="submit">Record payment</UiButton>
                <span v-if="disabled || dirty" class="text-copy leading-normal text-muted">Save before printing or recording a payment.</span>
              </fieldset>
            </form>
            <p class="mt-[22px] mb-4 border-t border-divider pt-5 text-copy leading-normal text-muted">Receipts cannot be edited. To correct one, delete it and create a new receipt. Deleting a record does not affect existing copies.</p>
          </section>
        </div>
        <DocumentPreview :draft="draft" :preview="preview" :receipt="activeReceipt" :invoice-printable="invoicePrintable"
          :disabled="disabled" @print-receipt="printReceipt" @show-invoice="showReceipt()" @logo-error="logoError" />
      </div>
    </main>
  </div>
  <AppDialog id="defaults-dialog" v-model:open="defaultsOpen" label="Business defaults">
    <UiButton class="float-right" aria-label="Close defaults" @click="defaultsOpen = false">x</UiButton>
    <h2 class="mb-[.83em] text-[1.1rem] font-bold tracking-[-.02em]">Business defaults</h2>
    <p class="mb-4 text-[.9rem] leading-normal text-muted">Used only for new invoices. Existing documents stay unchanged.</p>
    <form id="defaults-form" @submit.prevent="saveDefaults">
      <fieldset id="defaults-controls" class="min-w-0" :disabled="disabled">
        <UiTextarea v-model="defaultsDraft.from" label="Default From" name="defaultFrom" maxlength="10000" />
        <UiTextField v-model="defaultsDraft.taxRate" label="Default tax rate (%)" label-class="mt-[22px] border-t border-divider pt-5" name="defaultTax" inputmode="decimal" required />
        <UiTextarea v-model="defaultsDraft.paymentMethod" label="Default payment method" label-class="mt-[22px] border-t border-divider pt-5" name="defaultPaymentMethod" maxlength="10000" placeholder="Payment method and instructions" />
        <UiTextarea v-model="defaultsDraft.memo" label="Default memo" label-class="mt-[22px] border-t border-divider pt-5" name="defaultMemo" maxlength="10000" placeholder="A note for your clients" />
        <div class="mt-[22px] border-t border-divider pt-5">
          <label class="block text-copy font-semibold">Business logo<input id="logo-file" ref="logoFile" :class="fileInput" type="file" accept="image/png,image/jpeg" @change="changeLogo" /></label>
          <p class="mb-4 text-[.9rem] leading-normal text-muted">PNG or JPEG, up to 2 MB. Logos are resized to at most 1024 pixels and stored locally as PNG (up to 512 KB). New invoices and their receipts include the logo; existing documents stay unchanged.</p>
          <img id="defaults-logo" class="mb-[18px] block max-h-[85px] max-w-[min(180px,100%)] object-contain object-left" alt="Business logo preview" :hidden="!defaultsDraft.logo" :src="defaultsDraft.logo?.data" @error="logoError" />
          <UiButton id="remove-logo" :disabled="!defaultsDraft.logo" @click="removeLogo">Remove logo</UiButton>
        </div>
        <div class="mt-[18px] flex flex-wrap gap-2"><UiButton type="submit" variant="primary">Save defaults</UiButton></div>
      </fieldset>
    </form>
    <p id="defaults-error" class="mb-4 text-[.9rem] leading-normal whitespace-pre-wrap text-[#9b2929]" role="alert">{{ defaultsError }}</p>
  </AppDialog>
  <AppDialog id="backup-dialog" v-model:open="backupOpen" label="Backup and restore">
    <UiButton class="float-right" aria-label="Close backup" @click="backupOpen = false">x</UiButton>
    <h2 class="mb-[.83em] text-[1.1rem] font-bold tracking-[-.02em]">Backup &amp; restore</h2>
    <p class="mb-4 text-[.9rem] leading-normal text-muted">JSON backups preserve editable invoices, receipts, and defaults. They contain readable document data: keep them somewhere secure. PDFs alone cannot restore editable records.</p>
    <UiButton id="export-backup" :disabled="disabled" @click="exportBackup">Download JSON backup</UiButton>
    <div class="mt-[22px] border-t border-divider pt-5">
      <label class="block text-copy font-semibold">Upload a JSON backup<input id="backup-file" ref="backupFile" :class="fileInput" type="file" accept=".json,application/json" :disabled="disabled" @change="changeBackup" /></label>
      <p class="mb-4 text-[.9rem] leading-normal text-muted">Up to 25 MB. The entire file is validated before any records change.</p>
      <div id="restore-options" :hidden="!incoming">
        <p id="backup-summary" class="mb-4 text-[.9rem] leading-normal">{{ incoming ? `${incoming.invoices.length} invoices and ${incoming.receipts.length} receipts, plus business defaults.` : '' }}</p>
        <p class="mb-4 text-[.9rem] leading-normal text-muted">Merge adds new records and skips identical ones. ID or number conflicts block the entire merge. Replace removes all current invoices and receipts after a pre-restore backup and confirmation.</p>
        <fieldset v-if="defaultsConflict" class="min-w-0" :disabled="disabled">
         <legend class="mb-2 text-copy font-semibold">Business defaults differ. Which defaults should be used?</legend>
         <div class="grid gap-2 sm:grid-cols-2">
           <label v-for="option in defaultsOptions" :key="option.source" class="min-w-0 cursor-pointer rounded-md border border-line p-3 text-copy">
             <span class="flex items-start gap-2 font-semibold">
               <input v-model="defaultsSource" type="radio" name="restore-defaults" :value="option.source" :aria-labelledby="`restore-defaults-${option.source}`" class="mt-0.5 shrink-0 accent-accent" />
               <span :id="`restore-defaults-${option.source}`">{{ option.label }}</span>
             </span>
             <span v-if="option.values" class="mt-2 block space-y-1 whitespace-pre-wrap wrap-anywhere text-muted">
               <span class="block">From: {{ option.values.from || 'Not set' }}</span>
               <span class="block">Tax rate: {{ option.values.taxRate }}%</span>
               <span class="block">Payment method: {{ option.values.paymentMethod || 'Not set' }}</span>
               <span class="block">Memo: {{ option.values.memo || 'Not set' }}</span>
               <span v-if="option.values.logo" class="block">Logo: <img :src="option.values.logo.data" :alt="`${option.label} logo`" class="mt-1 max-h-14 max-w-full object-contain" @error="logoError" /></span>
               <span v-else class="block">Logo: Not set</span>
             </span>
           </label>
         </div>
        </fieldset>
        <div class="mt-[18px] flex flex-wrap gap-2">
          <UiButton id="merge-backup" :disabled="disabled || !incoming || (defaultsConflict && !defaultsSource)" @click="restoreBackup('merge')">Merge</UiButton>
          <UiButton id="replace-backup" variant="danger" :disabled="disabled || !incoming || (defaultsConflict && !defaultsSource)" @click="restoreBackup('replace')">Replace all records</UiButton>
        </div>
      </div>
    </div>
    <p id="backup-error" class="mb-4 text-[.9rem] leading-normal whitespace-pre-wrap text-[#9b2929]" role="alert">{{ backupError }}</p>
  </AppDialog>
</template>
