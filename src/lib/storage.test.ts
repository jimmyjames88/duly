import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialDefaults, readBackup, stable } from './documents';
import { sampleBackup, sampleInvoice } from './test-fixtures';
import { DocumentStore } from './storage';

let store: DocumentStore;
beforeEach(async () => { store = await DocumentStore.open(crypto.randomUUID()); });
afterEach(() => store.close());

describe('transactional document storage', () => {
  it('loads older stored defaults and merges legacy backups without changing existing invoices', async () => {
    const name = crypto.randomUUID();
    store.close();
    store = await DocumentStore.open(name);
    const legacyConnection = await openDB(name);
    await legacyConnection.put('settings', { from: 'Legacy business', taxRate: '5' }, 'defaults');
    await legacyConnection.put('invoices', sampleInvoice());
    legacyConnection.close();
    const saved = await store.all();
    expect(saved.defaults).toEqual({ ...initialDefaults, from: 'Legacy business', taxRate: '5' });
    await store.restore({
      ...sampleBackup(), defaults: { from: 'Legacy business', taxRate: '5' },
    }, 'merge');
    expect(await store.all()).toEqual(saved);
  });

  it('preserves the original write error when the database already aborted the transaction', async () => {
    const before = await store.all();
    const failure = new DOMException('Storage quota exceeded.', 'QuotaExceededError');
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function(this: IDBObjectStore) {
      this.transaction.abort();
      throw failure;
    });
    try { await expect(store.save(sampleInvoice())).rejects.toBe(failure); }
    finally { put.mockRestore(); }
    expect(await store.all()).toEqual(before);
  });

  it('preserves receipt snapshots across invoice edits and backup round trips', async () => {
    const invoice = await store.save(sampleInvoice());
    const receipt = await store.createReceipt(invoice, {
      number: 'R-1', date: '2026-11-25', amount: '40', method: 'Interac',
    });
    expect(receipt.balanceAfter).toBe(7300);
    await store.save({ ...invoice, number: 'INV-renamed', memo: 'Edited' }, invoice.id, invoice.updatedAt);
    const backup = await store.all();
    expect(backup.receipts[0]!.snapshot.number).toBe('INV-1');
    expect(backup.receipts[0]!.snapshot.memo).toBe('Thank you.');
    expect(backup.receipts[0]!.invoiceId).toBe(backup.invoices[0]!.id);
    expect(readBackup(JSON.parse(JSON.stringify(backup)))).toEqual(backup);
    const other = await DocumentStore.open(crypto.randomUUID());
    try {
      await other.restore(backup, 'replace', stable(await other.all()));
      expect(await other.all()).toEqual(backup);
    } finally { other.close(); }
  });

  it('rejects duplicate numbers, orphaning deletion, and stale writes', async () => {
    const invoice = await store.save(sampleInvoice());
    await expect(store.save(sampleInvoice())).rejects.toThrow('number is already');
    const receipt = await store.createReceipt(invoice, {
      number: 'R-1', date: '2026-11-25', amount: '120', method: 'Cash',
    });
    expect(receipt.balanceAfter).toBe(-700);
    await expect(store.createReceipt(invoice, {
      number: 'R-1', date: '2026-11-25', amount: '1', method: 'Cash',
    })).rejects.toThrow('number is already');
    await expect(store.deleteInvoice(invoice.id)).rejects.toThrow('linked receipts');
    const updated = await store.save(invoice, invoice.id, invoice.updatedAt);
    await expect(store.save(invoice, invoice.id, invoice.updatedAt)).rejects.toThrow('another tab');
    await expect(store.createReceipt(invoice, {
      number: 'R-2', date: '2026-11-25', amount: '1', method: 'Cash',
    })).rejects.toThrow('changed');
    await store.deleteReceipt(receipt.id);
    await store.deleteInvoice(updated.id);
    expect((await store.all()).invoices).toEqual([]);
  });

  it('leaves all records untouched on merge conflict or invalid restore', async () => {
    const invoice = await store.save(sampleInvoice());
    const before = await store.all();
    const incoming = sampleBackup();
    incoming.invoices = [sampleInvoice('INV-2', 'new-id'), { ...invoice, memo: 'Conflicting' }];
    await expect(store.restore(incoming, 'merge')).rejects.toThrow('ID conflict');
    expect(await store.all()).toEqual(before);
    await expect(store.restore({ ...incoming, receipts: [{
      id: 'orphan',
    }] }, 'replace', stable(before))).rejects.toThrow();
    expect(await store.all()).toEqual(before);
    await store.saveDefaults({ ...initialDefaults, from: 'New business', taxRate: '5' });
    await expect(store.restore(sampleBackup(), 'replace', stable(before))).rejects.toThrow('changed');
    expect((await store.all()).defaults.from).toBe('New business');
  });

  it('validates receipt totals, historical balance, and invoice references', async () => {
    const invoice = await store.save(sampleInvoice());
    await store.createReceipt(invoice, {
      number: 'R-1', date: '2026-11-25', amount: '40', method: 'Cash',
    });
    const backup = await store.all();
    const tampered = structuredClone(backup);
    tampered.receipts[0]!.totals.total++;
    expect(() => readBackup(tampered)).toThrow('totals');
    tampered.receipts[0] = { ...backup.receipts[0]!, balanceAfter: 0 };
    expect(() => readBackup(tampered)).toThrow('historical balance');
    tampered.receipts[0] = { ...backup.receipts[0]!, invoiceId: 'missing' };
    expect(() => readBackup(tampered)).toThrow('different invoice');
  });

  it('applies the selected defaults atomically and rejects stale choices', async () => {
    const backup = sampleBackup();
    backup.defaults.from = 'Backup business';
    const before = await store.all();
    await store.saveDefaults({ ...initialDefaults, from: 'Updated locally' });
    const local = await store.all();
    await expect(store.restore(backup, 'merge', undefined, { expected: before.defaults, source: 'backup' }))
      .rejects.toThrow('Local defaults changed');
    expect(await store.all()).toEqual(local);
    await store.restore(backup, 'merge', undefined, { expected: local.defaults, source: 'backup' });
    expect(await store.all()).toEqual(backup);
    await store.restore(before, 'replace', stable(backup), { expected: backup.defaults, source: 'local' });
    expect(await store.all()).toEqual({ ...before, defaults: backup.defaults });
  });
});
