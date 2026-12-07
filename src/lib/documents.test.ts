import { describe, expect, it } from 'vitest';
import {
  balance, calculate, formatCurrencyInput, initialDefaults, mergeBackups, newInvoice, paymentCents, readBackup, validDate,
  type ExpenseItem,
} from './documents';
import { sampleBackup, sampleInvoice, sampleLogo } from './test-fixtures';
import { calculatePreview } from './preview';

const expense: ExpenseItem = { kind: 'expense', description: 'Parking', subtotal: '5.00', tax: '0.25' };

it('accepts the available template IDs in version-1 backups and rejects unsupported values', () => {
  const legacy = sampleBackup();
  expect(readBackup(legacy)).not.toHaveProperty('documentTemplate');
  for (const documentTemplate of ['classic', 'modern', 'minimal']) {
    expect(readBackup({ ...legacy, documentTemplate })).toEqual({ ...legacy, documentTemplate });
  }
  for (const documentTemplate of ['unknown', null]) {
    expect(() => readBackup({ ...legacy, documentTemplate })).toThrow('Unrecognized document template');
  }
});

describe('invoice calculations', () => {
  it('formats CAD amounts without losing fractional-cent precision or masking invalid decimals', () => {
    expect(formatCurrencyInput('999999999999.999999', 6)).toBe('$999,999,999,999.999999');
    expect(formatCurrencyInput('.7', 2)).toBe('$0.70');
    expect(formatCurrencyInput('1.001', 2)).toBeUndefined();
    expect(formatCurrencyInput('', 6)).toBeUndefined();
  });

  it('rounds each fractional line half up, then tax on the rounded subtotal', () => {
    expect(calculate([
      { description: 'First', quantity: '0.5', price: '0.01' },
      { description: 'Second', quantity: '1', price: '0.005' },
    ], '25')).toEqual({ lines: [1, 1], subtotal: 2, tax: 1, total: 3 });
    expect(calculate(sampleInvoice().items, '0').total).toBe(10000);
  });

  it('handles partial payments and overpayment credit without clamping', () => {
    expect(balance(sampleInvoice(), [{ amount: 4000 }])).toBe(7300);
    expect(balance(sampleInvoice(), [{ amount: 12000 }])).toBe(-700);
  });

  it('calculates live and saved totals for line-item decimals without a leading zero', () => {
    const backup = sampleBackup();
    const invoice = backup.invoices[0]!;
    invoice.items = [
      { description: 'Consulting', quantity: '.5', price: '.99' },
      { ...expense, subtotal: '.99', tax: '.07' },
    ];
    const totals = { lines: [50, 106], subtotal: 149, tax: 14, total: 163 };
    expect(calculatePreview(invoice)).toEqual({
      totals, lines: [{ text: '$0.50', error: '' }, { text: '$1.06', error: '' }], error: '',
    });
    expect(calculate(readBackup(backup).invoices[0]!.items, invoice.taxRate)).toEqual(totals);
  });

  it('still rejects incomplete or overly precise line-item decimals', () => {
    expect(() => calculate([{ ...expense, subtotal: '.' }], '0')).toThrow('Expense subtotal');
    expect(() => calculate([{ ...expense, tax: '.001' }], '0')).toThrow('Expense tax');
    expect(() => calculate([{ description: 'Consulting', quantity: '.0', price: '.99' }], '0')).toThrow('Quantity');
    expect(() => calculate([{ description: 'Consulting', quantity: '.5', price: '.1234567' }], '0')).toThrow('Unit price');
  });

  it('adds expense tax once, independent of the rate on regular items', () => {
    expect(calculate([expense], '13')).toEqual({ lines: [525], subtotal: 500, tax: 25, total: 525 });
    expect(calculate([...sampleInvoice().items, expense], '13')).toEqual({
      lines: [10000, 525], subtotal: 10500, tax: 1325, total: 11825,
    });
    expect(calculate([{ ...expense, tax: '0' }], '100').total).toBe(500);
  });

  it('rejects negative, sub-cent, and out-of-range expenses', () => {
    expect(() => calculate([{ ...expense, subtotal: '-5' }], '0')).toThrow('Expense subtotal');
    expect(() => calculate([{ ...expense, tax: '0.001' }], '0')).toThrow('Expense tax');
    expect(() => calculate([{ ...expense, subtotal: '1000000000.00' }], '0')).toThrow('Expense total');
  });

  it('preserves sub-cent precision for large valid line extensions near a rounding boundary', () => {
    const totals = calculate([
      { description: 'High precision', quantity: '19999.999999', price: '5000.000001' },
    ], '0');
    expect(totals.total).toBe(10000000001);
  });

  it('rejects invalid, excessive, or overly precise amounts', () => {
    for (const amount of ['-1', '0', '1.001', 'NaN', '10000000000']) {
      expect(() => paymentCents(amount)).toThrow();
    }
    expect(paymentCents('12.34')).toBe(1234);
    expect(() => calculate([{ description: 'Huge', quantity: '999999999999', price: '100' }], '0')).toThrow();
    expect(() => calculate(sampleInvoice().items, '101')).toThrow();
    expect(() => validDate('2026-02-30', 'Date')).toThrow();
    expect(validDate('2024-02-29', 'Date')).toBe('2024-02-29');
  });
});

describe('backup validation and merge', () => {
  it('reads legacy defaults and merges older backups without inventing a defaults conflict', () => {
    const legacy = { ...sampleBackup(), defaults: { from: '', taxRate: '0' } };
    const restored = readBackup(legacy);
    expect(restored.defaults).toEqual(initialDefaults);
    expect(mergeBackups(sampleBackup(), restored).invoices).toEqual(legacy.invoices);
    expect(restored.invoices[0]).not.toHaveProperty('logo');
  });

  it('copies multiline defaults without branding new invoices and reads legacy backup branding', () => {
    const logo = sampleLogo();
    const defaults = {
      ...initialDefaults, paymentMethod: 'Interac\nPayment instructions', memo: 'Thank you\nAdditional note',
    };
    const invoice = newInvoice(defaults);
    expect(invoice.paymentMethod).toBe(defaults.paymentMethod);
    expect(invoice.memo).toBe(defaults.memo);
    expect(invoice.logo).toBeUndefined();
    const backup = sampleBackup();
    backup.defaults = defaults;
    backup.invoices[0] = { ...sampleInvoice(), ...invoice, number: 'INV-1', billTo: 'Client', from: 'Business',
      items: sampleInvoice().items };
    expect(readBackup(JSON.parse(JSON.stringify(backup)))).toEqual(backup);
    expect(readBackup({ ...backup, defaults: { ...defaults, logo } })).toEqual({ ...backup, businessLogo: logo });
    const badLogo = { ...backup, businessLogo: { ...logo, width: 99 } };
    expect(() => readBackup(badLogo)).toThrow('invalid PNG dimensions');
    expect(() => readBackup({ ...backup, defaults: { ...defaults, logo: {
      ...logo, data: 'https://example.com/logo.png',
    } } })).toThrow('Stored logo');
  });

  it('adds new IDs, skips identical records, and rejects collisions', () => {
    const local = sampleBackup();
    const incoming = sampleBackup();
    incoming.invoices.push(sampleInvoice('INV-2', 'invoice-2'));
    expect(mergeBackups(local, incoming).invoices).toHaveLength(2);
    incoming.invoices[0]!.memo = 'Changed';
    expect(() => mergeBackups(local, incoming)).toThrow('ID conflict');
    incoming.invoices = [sampleInvoice('INV-1', 'different-id')];
    expect(() => mergeBackups(local, incoming)).toThrow('numbers must be unique');
    incoming.defaults.taxRate = '5';
    expect(() => mergeBackups(local, incoming)).toThrow('defaults conflict');
    expect(local.invoices).toHaveLength(1);
  });

  it('rejects malformed documents and unsupported schemas', () => {
    expect(() => readBackup({ ...sampleBackup(), version: 2 })).toThrow('version');
    expect(() => readBackup({ ...sampleBackup(), invoices: [{}] })).toThrow();
    const backup = sampleBackup();
    backup.invoices.push(sampleInvoice(' INV-1 ', 'another-id'));
    expect(() => readBackup(backup)).toThrow('numbers must be unique');
  });

  it('validates expense rows in backups without treating unknown types as regular items', () => {
    const backup = sampleBackup();
    backup.invoices[0]!.items.push(expense);
    expect(readBackup(backup)).toEqual(backup);
    const invoice = backup.invoices[0]!;
    expect(() => readBackup({ ...backup, invoices: [{ ...invoice, items: [{ ...expense, tax: undefined }] }] }))
      .toThrow('Expense tax');
    expect(() => readBackup({ ...backup, invoices: [{ ...invoice, items: [{ ...invoice.items[0], kind: 'unknown' }] }] }))
      .toThrow('Unsupported line item type');
  });
});
