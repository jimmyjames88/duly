import { invoke } from '@tauri-apps/api/core';
import {
  balance, calculate, initialDefaults, mergeBackups, numberKey, paidTotal, paymentCents,
  readBackup, requireText, stable, validDate, validateDefaults, validateInvoice,
  type Backup, type Defaults, type Invoice, type InvoiceFields, type Receipt,
} from './documents';
import type { DocumentStorage } from './storage';
import { DocumentStore } from './storage';

interface StoredBackup {
  version: 1;
  invoices: Invoice[];
  receipts: Receipt[];
  defaults: unknown;
}

/**
 * SQLite-backed storage inside Tauri. All validation and document assembly
 * happens here in TypeScript; the Rust commands enforce the transactional
 * preconditions (freshness, uniqueness, linked-receipt guards) at write time.
 */
export class SqliteStore implements DocumentStorage {
  static async open(): Promise<SqliteStore> {
    await migrateFromIndexedDB();
    return new SqliteStore();
  }

  close(): void {}

  persistenceLabel(): string {
    return 'Records are stored in this device\u2019s local SQLite database. Backups are still essential.';
  }

  async all(): Promise<Backup> {
    const raw = await invoke<StoredBackup>('storage_all');
    return {
      version: 1, invoices: raw.invoices, receipts: raw.receipts,
      defaults: validateDefaults(raw.defaults ?? initialDefaults),
    };
  }

  async save(fields: InvoiceFields, id?: string, expectedUpdatedAt?: string): Promise<Invoice> {
    validateInvoice(fields);
    const record: Invoice = {
      ...structuredClone(fields), number: numberKey(fields.number),
      id: id ?? crypto.randomUUID(),
      updatedAt: new Date(Math.max(Date.now(), expectedUpdatedAt ? Date.parse(expectedUpdatedAt) + 1 : 0)).toISOString(),
    };
    await invoke('storage_save_invoice', {
      record,
      // An id without a timestamp means the caller holds an unknown revision;
      // the empty string can never match and surfaces the stale-write error.
      expectedUpdatedAt: id ? expectedUpdatedAt ?? '' : undefined,
      totalCents: calculate(fields.items, fields.taxRate).total,
    });
    return record;
  }

  async createReceipt(invoice: Invoice, fields: {
    number: string; date: string; amount: string; method: string;
  }): Promise<Receipt> {
    const number = numberKey(fields.number);
    validDate(fields.date, 'Payment date');
    requireText(fields.method, 'Payment method');
    const amount = paymentCents(fields.amount);
    const { invoices, receipts } = await this.all();
    const current = invoices.find((record) => record.id === invoice.id);
    if (!current || current.updatedAt !== invoice.updatedAt) {
      throw new Error('The invoice changed or was removed. Reload before recording payment.');
    }
    const previous = receipts.filter((record) => record.invoiceId === invoice.id);
    const receipt: Receipt = {
      id: crypto.randomUUID(), invoiceId: current.id, number, date: fields.date,
      method: fields.method, amount, snapshot: structuredClone(current),
      totals: calculate(current.items, current.taxRate),
      createdAt: new Date().toISOString(), paidBefore: paidTotal(previous),
      balanceAfter: balance(current, [...previous, { amount }]),
    };
    await invoke('storage_create_receipt', { receipt, expectedInvoiceUpdatedAt: invoice.updatedAt });
    return receipt;
  }

  async deleteInvoice(id: string): Promise<void> {
    await invoke('storage_delete_invoice', { id });
  }

  async deleteReceipt(id: string): Promise<void> {
    await invoke('storage_delete_receipt', { id });
  }

  async saveDefaults(defaults: Defaults): Promise<void> {
    await invoke('storage_save_defaults', { defaults: validateDefaults(defaults) });
  }

  async restore(backup: unknown, mode: 'merge' | 'replace', expectedLocal?: string): Promise<void> {
    const incoming = readBackup(backup);
    const local = await this.all();
    if (mode === 'replace' && stable(local) !== expectedLocal) {
      throw new Error('Local records changed since the pre-restore backup. Try again.');
    }
    const result = mode === 'merge' ? mergeBackups(local, incoming) : incoming;
    await invoke('storage_replace_all', {
      backup: result,
      expectedInvoices: local.invoices.map((invoice) => [invoice.id, invoice.updatedAt]),
      expectedReceipts: local.receipts.map((receipt) => receipt.id),
    });
  }
}

/**
 * One-time import of records this device stored before the SQLite backend
 * existed. Only runs against an empty database; the IndexedDB records are
 * left untouched as an extra safety net. The marker is written only after a
 * successful pass so a failed migration is retried on the next launch.
 */
async function migrateFromIndexedDB(): Promise<void> {
  if (await invoke<unknown>('storage_read_setting', { key: 'migrated' })) return;
  const current = await invoke<StoredBackup>('storage_all');
  const empty = !current.invoices.length && !current.receipts.length && current.defaults === null;
  if (empty && typeof indexedDB !== 'undefined') {
    const legacy = await DocumentStore.open();
    try {
      const backup = await legacy.all();
      if (backup.invoices.length || backup.receipts.length || stable(backup.defaults) !== stable(initialDefaults)) {
        await invoke('storage_replace_all', {
          backup: readBackup(backup), expectedInvoices: [], expectedReceipts: [],
        });
      }
    } finally { legacy.close(); }
  }
  await invoke('storage_save_setting', { key: 'migrated', data: new Date().toISOString() });
}
