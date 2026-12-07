import Decimal from 'decimal.js';
import { defaultDocumentTemplate, readDocumentTemplate, type DocumentTemplate } from './document-templates';
import { readLogo, type Logo } from './logos';

const ExactDecimal = Decimal.clone({ precision: 40 });
const cad = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });

interface StandardItem {
  kind?: never;
  description: string;
  quantity: string;
  price: string;
}

export interface ExpenseItem {
  kind: 'expense';
  description: string;
  subtotal: string;
  tax: string;
}

export type LineItem = StandardItem | ExpenseItem;

export interface InvoiceFields {
  number: string;
  date: string;
  dueDate: string;
  billTo: string;
  from: string;
  items: LineItem[];
  paymentMethod: string;
  taxRate: string;
  memo: string;
  logo?: Logo;
}

export interface Invoice extends InvoiceFields {
  id: string;
  updatedAt: string;
}

export interface Totals {
  lines: number[];
  subtotal: number;
  tax: number;
  total: number;
}

export interface Receipt {
  id: string;
  invoiceId: string;
  number: string;
  date: string;
  amount: number;
  method: string;
  createdAt: string;
  snapshot: Invoice;
  totals: Totals;
  paidBefore: number;
  balanceAfter: number;
}

export interface Defaults {
  from: string;
  taxRate: string;
  paymentMethod: string;
  memo: string;
}

export type DefaultsSource = 'local' | 'backup';

export interface Backup {
  version: 1;
  invoices: Invoice[];
  receipts: Receipt[];
  defaults: Defaults;
  businessLogo?: Logo;
  documentTemplate?: DocumentTemplate;
}

export const initialDefaults: Defaults = { from: '', taxRate: '0', paymentMethod: '', memo: '' };
const MAX_CENTS = 100_000_000_000;
const MAX_TEXT = 10_000;
export const MAX_LINE_ITEMS = 500;

export function requireText(value: unknown, label: string, required = true): string {
  if (typeof value !== 'string' || value.length > MAX_TEXT || (required && !value.trim())) {
    throw new Error(`${label} must be ${required ? 'nonempty ' : ''}text under ${MAX_TEXT + 1} characters.`);
  }
  return value;
}

export function numberKey(value: string): string {
  return requireText(value, 'Document number').trim();
}

export function validDate(value: unknown, label: string): string {
  const date = requireText(value, label);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 4) === '0000' ||
      !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`${label} must be a valid calendar date.`);
  }
  return date;
}

function isDecimal(value: unknown, precision: 2 | 6): value is string {
  const pattern = precision === 2
    ? /^(?:\d{1,12}|\d{0,12}\.\d{1,2})$/
    : /^(?:\d{1,12}|\d{0,12}\.\d{1,6})$/;
  return typeof value === 'string' && pattern.test(value);
}

function decimal(value: unknown, label: string, positive = false, precision: 2 | 6 = 6): Decimal {
  if (!isDecimal(value, precision)) {
    throw new Error(`${label} must be a nonnegative decimal with at most ${precision === 2 ? 'two' : 'six'} decimal places.`);
  }
  const result = new ExactDecimal(value);
  if (positive && result.isZero()) throw new Error(`${label} must be greater than zero.`);
  return result;
}

export function checkedCents(value: number, label = 'Amount', allowNegative = false): number {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_CENTS || (!allowNegative && value < 0)) {
    throw new Error(`${label} is outside the supported monetary range.`);
  }
  return value;
}

function cents(value: Decimal): number {
  return checkedCents(value.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
}

export function paymentCents(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Payment must have at most two decimal places.');
  const amount = cents(decimal(value, 'Payment', true));
  if (amount <= 0) throw new Error('Payment must be at least one cent.');
  return amount;
}

export function calculate(items: LineItem[], taxRate: string): Totals {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINE_ITEMS) {
    throw new Error(`An invoice needs between 1 and ${MAX_LINE_ITEMS} line items.`);
  }
  let itemSubtotal = 0;
  let expenseSubtotal = 0;
  let expenseTax = 0;
  const lines = items.map((item) => {
    if (item.kind === 'expense') {
      requireText(item.description, 'Expense description');
      const subtotal = cents(decimal(item.subtotal, 'Expense subtotal', false, 2));
      const tax = cents(decimal(item.tax, 'Expense tax', false, 2));
      expenseSubtotal += subtotal;
      expenseTax += tax;
      return checkedCents(subtotal + tax, 'Expense total');
    }
    requireText(item.description, 'Item description');
    const subtotal = cents(decimal(item.quantity, 'Quantity', true).times(decimal(item.price, 'Unit price')));
    itemSubtotal += subtotal;
    return subtotal;
  });
  const subtotal = checkedCents(itemSubtotal + expenseSubtotal, 'Subtotal');
  const rate = decimal(taxRate, 'Tax rate');
  if (rate.gt(100)) throw new Error('Tax rate cannot exceed 100%.');
  const itemTax = new ExactDecimal(itemSubtotal).times(rate).div(100)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  const tax = checkedCents(itemTax + expenseTax, 'Tax');
  return { lines, subtotal, tax, total: checkedCents(subtotal + tax, 'Grand total') };
}

export function validateInvoice(invoice: InvoiceFields): void {
  numberKey(invoice.number);
  validDate(invoice.date, 'Invoice date');
  validDate(invoice.dueDate, 'Due date');
  if (invoice.dueDate < invoice.date) throw new Error('Due date cannot be before the invoice date.');
  requireText(invoice.billTo, 'Bill to');
  requireText(invoice.from, 'From');
  requireText(invoice.paymentMethod, 'Payment method', false);
  requireText(invoice.memo, 'Memo', false);
  readLogo(invoice.logo);
  calculate(invoice.items, invoice.taxRate);
}

export function paidTotal(receipts: Pick<Receipt, 'amount'>[]): number {
  return checkedCents(receipts.reduce((sum, receipt) => sum + checkedCents(receipt.amount), 0), 'Total payments');
}

export function balance(invoice: Invoice, receipts: Pick<Receipt, 'amount'>[]): number {
  return checkedCents(calculate(invoice.items, invoice.taxRate).total - paidTotal(receipts),
    'Balance', true);
}

export function money(value: number): string {
  return cad.format(value / 100);
}

export function formatCurrencyInput(value: string, precision: 2 | 6): string | undefined {
  if (!isDecimal(value, precision)) return undefined;
  const [whole, fraction = ''] = value.split('.');
  // Keep fractional-cent digits exact, even for prices too large for a JS number to preserve them.
  const digits = fraction.replace(/0+$/, '').padEnd(2, '0');
  return cad.formatToParts(Number(whole))
    .map((part) => part.type === 'fraction' ? digits : part.value)
    .join('');
}

export function today(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function newInvoice(defaults: Defaults): InvoiceFields {
  return {
    number: '', date: today(), dueDate: today(), from: defaults.from, billTo: '',
    items: [{ description: '', quantity: '1', price: '0' }],
    taxRate: defaults.taxRate, paymentMethod: defaults.paymentMethod, memo: defaults.memo,
  };
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function timestamp(value: unknown): string {
  const text = requireText(value, 'Record timestamp');
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text) || !Number.isFinite(Date.parse(text))) {
    throw new Error('Record timestamp is invalid.');
  }
  return text;
}

function readInvoice(value: unknown): Invoice {
  const input = object(value, 'Invoice');
  if (!Array.isArray(input.items)) throw new Error('Invoice items must be an array.');
  const invoice: Invoice = {
    id: requireText(input.id, 'Invoice ID'), updatedAt: timestamp(input.updatedAt),
    number: numberKey(requireText(input.number, 'Invoice number')),
    date: validDate(input.date, 'Invoice date'), dueDate: validDate(input.dueDate, 'Due date'),
    from: requireText(input.from, 'From'), billTo: requireText(input.billTo, 'Bill to'),
    paymentMethod: requireText(input.paymentMethod, 'Payment method', false),
    memo: requireText(input.memo, 'Memo', false),
    taxRate: requireText(input.taxRate, 'Tax rate'),
    ...(input.logo === undefined ? {} : { logo: readLogo(input.logo) }),
    items: input.items.map((value) => {
      const item = object(value, 'Line item');
      if (item.kind === 'expense') {
        return {
          kind: 'expense',
          description: requireText(item.description, 'Expense description'),
          subtotal: requireText(item.subtotal, 'Expense subtotal'),
          tax: requireText(item.tax, 'Expense tax'),
        };
      }
      if (item.kind !== undefined) throw new Error('Unsupported line item type.');
      return {
        description: requireText(item.description, 'Description'),
        quantity: requireText(item.quantity, 'Quantity'),
        price: requireText(item.price, 'Price'),
      };
    }),
  };
  validateInvoice(invoice);
  return invoice;
}

function integer(value: unknown, label: string, negative = false): number {
  if (typeof value !== 'number') throw new Error(`${label} must be integer cents.`);
  return checkedCents(value, label, negative);
}

export function validateDefaults(value: unknown): Defaults {
  const input = object(value, 'Defaults');
  const defaults = {
    from: requireText(input.from, 'Default From', false),
    taxRate: requireText(input.taxRate, 'Default tax'),
    paymentMethod: requireText(input.paymentMethod === undefined ? '' : input.paymentMethod, 'Default payment method', false),
    memo: requireText(input.memo === undefined ? '' : input.memo, 'Default memo', false),
  };
  if (decimal(defaults.taxRate, 'Default tax').gt(100)) throw new Error('Default tax cannot exceed 100%.');
  return defaults;
}

export function readStoredSettings(value: unknown): Pick<Backup, 'defaults' | 'businessLogo'> & { documentTemplate: DocumentTemplate } {
  const defaults = validateDefaults(value);
  const input = object(value, 'Defaults');
  const businessLogo = readLogo(input.logo);
  const documentTemplate = input.documentTemplate === undefined ? defaultDocumentTemplate : readDocumentTemplate(input.documentTemplate);
  return { defaults, documentTemplate, ...(businessLogo ? { businessLogo } : {}) };
}

export function readBackup(value: unknown): Backup {
  const input = object(value, 'Backup');
  if (input.version !== 1) throw new Error('Unsupported backup version.');
  if (!Array.isArray(input.invoices) || !Array.isArray(input.receipts)) {
    throw new Error('Backup must contain invoices and receipts arrays.');
  }
  const invoices = input.invoices.map(readInvoice);
  const receipts: Receipt[] = input.receipts.map((value) => {
    const receipt = object(value, 'Receipt');
    const snapshot = readInvoice(receipt.snapshot);
    const totals = calculate(snapshot.items, snapshot.taxRate);
    if (stable(receipt.totals) !== stable(totals)) throw new Error('Receipt snapshot totals do not match.');
    const amount = integer(receipt.amount, 'Receipt amount');
    if (amount === 0) throw new Error('Receipt amount must be positive.');
    const paidBefore = integer(receipt.paidBefore, 'Previous payments');
    const balanceAfter = integer(receipt.balanceAfter, 'Historical balance', true);
    if (balanceAfter !== totals.total - checkedCents(paidBefore + amount)) {
      throw new Error('Receipt historical balance does not match.');
    }
    const result: Receipt = {
      id: requireText(receipt.id, 'Receipt ID'),
      invoiceId: requireText(receipt.invoiceId, 'Receipt invoice ID'),
      number: numberKey(requireText(receipt.number, 'Receipt number')),
      date: validDate(receipt.date, 'Payment date'),
      method: requireText(receipt.method, 'Payment method'),
      createdAt: timestamp(receipt.createdAt), amount, snapshot, totals, paidBefore, balanceAfter,
    };
    if (snapshot.id !== result.invoiceId) throw new Error('Receipt snapshot references a different invoice.');
    return result;
  });
  unique(invoices, 'Invoice');
  unique(receipts, 'Receipt');
  const ids = new Set(invoices.map((invoice) => invoice.id));
  for (const receipt of receipts) {
    if (!ids.has(receipt.invoiceId)) throw new Error('Backup contains a receipt without its invoice.');
  }
  for (const invoice of invoices) balance(invoice, receipts.filter((receipt) => receipt.invoiceId === invoice.id));
  const { defaults, businessLogo: legacyLogo } = readStoredSettings(input.defaults);
  const businessLogo = input.businessLogo === undefined ? legacyLogo : readLogo(input.businessLogo);
  const documentTemplate = input.documentTemplate === undefined ? undefined : readDocumentTemplate(input.documentTemplate);
  return { version: 1, invoices, receipts, defaults, ...(businessLogo ? { businessLogo } : {}),
    ...(documentTemplate === undefined ? {} : { documentTemplate }) };
}

function unique(records: { id: string; number: string }[], label: string): void {
  if (new Set(records.map((record) => record.id)).size !== records.length) throw new Error(`${label} IDs must be unique.`);
  if (new Set(records.map((record) => numberKey(record.number))).size !== records.length) {
    throw new Error(`${label} numbers must be unique.`);
  }
}

export function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`;
}

export function defaultsDiffer(local: Pick<Backup, 'defaults' | 'documentTemplate'>, incoming: Backup): boolean {
  return stable(local.defaults) !== stable(incoming.defaults) ||
    (incoming.documentTemplate !== undefined && incoming.documentTemplate !== (local.documentTemplate ?? defaultDocumentTemplate));
}

export function mergeBackups(local: Backup, incoming: Backup, defaultsSource?: DefaultsSource, logoSource?: DefaultsSource): Backup {
  local = readBackup(local);
  incoming = readBackup(incoming);
  function merge<T extends { id: string; number: string }>(existing: T[], additions: T[], label: string): T[] {
    const records = new Map(existing.map((record) => [record.id, record]));
    for (const record of additions) {
      const previous = records.get(record.id);
      if (previous && stable(previous) !== stable(record)) {
        throw new Error(`${label} ID conflict for number "${record.number}". Nothing was imported.`);
      }
      if (!previous) records.set(record.id, record);
    }
    return [...records.values()];
  }
  if (!defaultsSource && defaultsDiffer(local, incoming)) {
    throw new Error('Saved defaults conflict. Choose which defaults to use before importing.');
  }
  if (!logoSource && stable(local.businessLogo) !== stable(incoming.businessLogo)) {
    throw new Error('Business logos differ. Choose which logo to use before importing.');
  }
  return readBackup({
    version: 1, defaults: defaultsSource === 'backup' ? incoming.defaults : local.defaults,
    businessLogo: logoSource === 'backup' ? incoming.businessLogo : local.businessLogo,
    documentTemplate: defaultsSource === 'backup' ? incoming.documentTemplate ?? local.documentTemplate : local.documentTemplate,
    invoices: merge(local.invoices, incoming.invoices, 'Invoice'),
    receipts: merge(local.receipts, incoming.receipts, 'Receipt'),
  });
}
