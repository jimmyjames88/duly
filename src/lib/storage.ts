import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  balance, calculate, defaultsDiffer, initialDefaults, mergeBackups, numberKey, paidTotal, paymentCents,
  readBackup, readStoredSettings, requireText, stable, validDate, validateDefaults, validateInvoice,
  type Backup, type Defaults, type DefaultsSource, type Invoice, type InvoiceFields, type Receipt,
} from './documents';
import { defaultDocumentTemplate, readDocumentTemplate, type DocumentTemplate } from './document-templates';
import { isTauri } from './host';
import { readLogo, type Logo } from './logos';

interface DocumentDB extends DBSchema {
  invoices: { key: string; value: Invoice; indexes: { number: string } };
  receipts: { key: string; value: Receipt; indexes: { number: string; invoiceId: string } };
  settings: { key: string; value: StoredSettings };
}

type StoredSettings = Defaults & { logo?: Logo; documentTemplate?: DocumentTemplate };

/** Backend-agnostic contract for persisting invoices, receipts, and defaults. */
export interface DocumentStorage {
  close(): void;
  all(): Promise<Backup>;
  save(fields: InvoiceFields, id?: string, expectedUpdatedAt?: string): Promise<Invoice>;
  createReceipt(invoice: Invoice, fields: {
    number: string; date: string; amount: string; method: string;
  }): Promise<Receipt>;
  deleteInvoice(id: string): Promise<void>;
  deleteReceipt(id: string): Promise<void>;
  saveSettings(defaults: Defaults, template: DocumentTemplate, businessLogo?: Logo): Promise<void>;
  restore(backup: unknown, mode: 'merge' | 'replace', expectedLocal?: string, defaults?: RestoreDefaults): Promise<void>;
  /** Human-readable persistence description, or undefined to use browser persistence messaging. */
  persistenceLabel?(): string;
}

export interface RestoreDefaults {
  expected: Defaults;
  source?: DefaultsSource;
  expectedLogo?: Logo;
  logoSource?: DefaultsSource;
  expectedDocumentTemplate?: DocumentTemplate;
}

// Keep the existing on-disk settings shape so the native transaction can compare and save it atomically.
export function storedSettings(defaults: Defaults, businessLogo?: Logo, documentTemplate?: DocumentTemplate): StoredSettings {
  const logo = readLogo(businessLogo);
  return { ...validateDefaults(defaults), ...(logo ? { logo } : {}),
    ...(documentTemplate === undefined ? {} : { documentTemplate: readDocumentTemplate(documentTemplate) }) };
}

export function prepareRestore(local: Backup, incoming: Backup, mode: 'merge' | 'replace',
  expectedLocal?: string, defaults?: RestoreDefaults): Backup {
  if (mode === 'replace' && stable(local) !== expectedLocal) {
    throw new Error('Local records changed since the pre-restore backup. Try again.');
  }
  if (defaults && (stable(local.defaults) !== stable(defaults.expected) ||
    (local.documentTemplate ?? defaultDocumentTemplate) !== (defaults.expectedDocumentTemplate ?? defaultDocumentTemplate))) {
    throw new Error('Local defaults changed after upload. Close the dialog and upload the backup again.');
  }
  if (defaults && stable(local.businessLogo) !== stable(defaults.expectedLogo)) {
    throw new Error('The business logo changed after upload. Close the dialog and upload the backup again.');
  }
  if (mode === 'merge') return mergeBackups(local, incoming, defaults?.source, defaults?.logoSource);
  if (!defaults?.source && defaultsDiffer(local, incoming)) {
    throw new Error('Saved defaults conflict. Choose which defaults to use before importing.');
  }
  if (!defaults?.logoSource && stable(local.businessLogo) !== stable(incoming.businessLogo)) {
    throw new Error('Business logos differ. Choose which logo to use before importing.');
  }
  const { businessLogo: incomingLogo, documentTemplate: incomingTemplate, ...records } = incoming;
  const businessLogo = defaults?.logoSource === 'local' ? local.businessLogo : incomingLogo;
  const documentTemplate = defaults?.source === 'backup' ? incomingTemplate ?? local.documentTemplate : local.documentTemplate;
  return { ...records, defaults: defaults?.source === 'local' ? local.defaults : incoming.defaults,
    ...(businessLogo ? { businessLogo } : {}), ...(documentTemplate === undefined ? {} : { documentTemplate }) };
}

/** Opens the storage backend for the current host: SQLite inside Tauri, IndexedDB in browsers. */
export async function openStorage(): Promise<DocumentStorage> {
  if (isTauri()) return (await import('./sqlite')).SqliteStore.open();
  return DocumentStore.open();
}

async function failTransaction(tx: { abort(): void; done: Promise<void> }, error: unknown): Promise<never> {
  try { tx.abort(); }
  catch (abortError) {
    if (!(abortError instanceof DOMException && abortError.name === 'InvalidStateError')) throw abortError;
  }
  // A failed request can already have aborted the transaction; preserve the original error.
  await tx.done.catch(() => {});
  throw error;
}

export class DocumentStore implements DocumentStorage {
  private constructor(private db: IDBPDatabase<DocumentDB>) {}

  static async open(name = 'invoice-maker'): Promise<DocumentStore> {
    const db = await openDB<DocumentDB>(name, 1, {
      upgrade(db) {
        db.createObjectStore('invoices', { keyPath: 'id' }).createIndex('number', 'number', { unique: true });
        const receipts = db.createObjectStore('receipts', { keyPath: 'id' });
        receipts.createIndex('number', 'number', { unique: true });
        receipts.createIndex('invoiceId', 'invoiceId');
        db.createObjectStore('settings');
      },
      blocked() {
        window.dispatchEvent(new CustomEvent('storage-error', {
          detail: 'Database upgrade is blocked. Close other tabs using this app, then reload.',
        }));
      },
      blocking() {
        db.close();
        window.dispatchEvent(new CustomEvent('storage-error', {
          detail: 'Another tab upgraded the database. Reload before continuing.',
        }));
      },
      terminated() {
        window.dispatchEvent(new CustomEvent('storage-error', {
          detail: 'The database connection ended unexpectedly. Reload before continuing.',
        }));
      },
    });
    return new DocumentStore(db);
  }

  close(): void { this.db.close(); }

  async all(): Promise<Backup> {
    const tx = this.db.transaction(['invoices', 'receipts', 'settings'], 'readonly');
    const [invoices, receipts, defaults] = await Promise.all([
      tx.objectStore('invoices').getAll(), tx.objectStore('receipts').getAll(),
      tx.objectStore('settings').get('defaults'),
    ]);
    await tx.done;
    return { version: 1, invoices, receipts, ...readStoredSettings(defaults ?? initialDefaults) };
  }

  async save(fields: InvoiceFields, id?: string, expectedUpdatedAt?: string): Promise<Invoice> {
    validateInvoice(fields);
    const tx = this.db.transaction(['invoices', 'receipts'], 'readwrite');
    try {
      const invoices = tx.objectStore('invoices');
      const existing = id ? await invoices.get(id) : undefined;
      if (id && !existing) throw new Error('This invoice no longer exists. Reload the list.');
      if (existing && existing.updatedAt !== expectedUpdatedAt) {
        throw new Error('This invoice changed in another tab. Reload before saving.');
      }
      const duplicate = await invoices.index('number').get(numberKey(fields.number));
      if (duplicate && duplicate.id !== id) throw new Error('That invoice number is already in use.');
      const record: Invoice = {
        ...structuredClone(fields), number: numberKey(fields.number),
        id: id ?? crypto.randomUUID(),
        updatedAt: new Date(Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)).toISOString(),
      };
      const receipts = await tx.objectStore('receipts').index('invoiceId').getAll(record.id);
      balance(record, receipts);
      await invoices.put(record);
      await tx.done;
      return record;
    } catch (error) {
      return failTransaction(tx, error);
    }
  }

  async createReceipt(invoice: Invoice, fields: {
    number: string; date: string; amount: string; method: string;
  }): Promise<Receipt> {
    const number = numberKey(fields.number);
    validDate(fields.date, 'Payment date');
    requireText(fields.method, 'Payment method');
    const amount = paymentCents(fields.amount);
    const tx = this.db.transaction(['invoices', 'receipts'], 'readwrite');
    try {
      const current = await tx.objectStore('invoices').get(invoice.id);
      if (!current || current.updatedAt !== invoice.updatedAt) {
        throw new Error('The invoice changed or was removed. Reload before recording payment.');
      }
      const receipts = tx.objectStore('receipts');
      if (await receipts.index('number').get(number)) throw new Error('That receipt number is already in use.');
      const previous = await receipts.index('invoiceId').getAll(invoice.id);
      const totals = calculate(current.items, current.taxRate);
      const receipt: Receipt = {
        id: crypto.randomUUID(), invoiceId: current.id, number, date: fields.date,
        method: fields.method, amount, snapshot: structuredClone(current), totals,
        createdAt: new Date().toISOString(), paidBefore: paidTotal(previous),
        balanceAfter: balance(current, [...previous, { amount }]),
      };
      await receipts.add(receipt);
      await tx.done;
      return receipt;
    } catch (error) {
      return failTransaction(tx, error);
    }
  }

  async deleteInvoice(id: string): Promise<void> {
    const tx = this.db.transaction(['invoices', 'receipts'], 'readwrite');
    try {
      if (await tx.objectStore('receipts').index('invoiceId').count(id)) {
        throw new Error('Remove linked receipts before deleting this invoice.');
      }
      await tx.objectStore('invoices').delete(id);
      await tx.done;
    } catch (error) {
      return failTransaction(tx, error);
    }
  }

  async deleteReceipt(id: string): Promise<void> {
    await this.db.delete('receipts', id);
  }

  async saveSettings(defaults: Defaults, template: DocumentTemplate, businessLogo?: Logo): Promise<void> {
    await this.db.put('settings', storedSettings(defaults, businessLogo, template), 'defaults');
  }

  async restore(backup: unknown, mode: 'merge' | 'replace', expectedLocal?: string, defaults?: RestoreDefaults): Promise<void> {
    const incoming = readBackup(backup);
    const tx = this.db.transaction(['invoices', 'receipts', 'settings'], 'readwrite');
    try {
      const local: Backup = {
        version: 1,
        invoices: await tx.objectStore('invoices').getAll(),
        receipts: await tx.objectStore('receipts').getAll(),
        ...readStoredSettings((await tx.objectStore('settings').get('defaults')) ?? initialDefaults),
      };
      const result = prepareRestore(local, incoming, mode, expectedLocal, defaults);
      await tx.objectStore('invoices').clear();
      await tx.objectStore('receipts').clear();
      await tx.objectStore('settings').clear();
      for (const invoice of result.invoices) await tx.objectStore('invoices').add(invoice);
      for (const receipt of result.receipts) await tx.objectStore('receipts').add(receipt);
      await tx.objectStore('settings').put(storedSettings(result.defaults, result.businessLogo, result.documentTemplate), 'defaults');
      await tx.done;
    } catch (error) {
      return failTransaction(tx, error);
    }
  }
}
