import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { calculate, readBackup, stable, type Backup, type Receipt } from '../src/lib/documents';
import { sampleBackup, sampleLogo } from '../src/lib/test-fixtures';

async function createInvoice(page: Page, number = 'INV-1', memo = 'Merci de votre confiance.'): Promise<void> {
  await page.locator('[name="number"]').fill(number);
  await page.locator('[name="date"]').fill('2026-11-25');
  await page.locator('[name="dueDate"]').fill('2026-12-25');
  await page.locator('[name="from"]').fill('Atelier Érable\nMontréal, QC');
  await page.locator('[name="billTo"]').fill('Example Client\nToronto, ON');
  await page.getByRole('textbox', { name: 'Item description', exact: true }).fill('Design consultation');
  await page.getByRole('textbox', { name: 'Item quantity', exact: true }).fill('2.5');
  await page.getByRole('textbox', { name: 'Item price', exact: true }).fill('40');
  await page.locator('[name="taxRate"]').fill('13');
  await page.locator('[name="memo"]').fill(memo);
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
}

async function payment(page: Page, number: string, amount: string, method = 'Interac'): Promise<void> {
  await page.locator('[name="receiptNumber"]').fill(number);
  await page.locator('[name="amount"]').fill(amount);
  await page.locator('[name="method"]').fill(method);
  await page.getByRole('button', { name: 'Record payment', exact: true }).click();
}

async function download(page: Page, selector: string): Promise<{ name: string; bytes: Buffer }> {
  const pending = page.waitForEvent('download');
  await page.locator(selector).click();
  const file = await pending;
  expect(await file.failure()).toBeNull();
  const path = await file.path();
  if (!path) throw new Error('The browser did not persist the downloaded file.');
  const result = { name: file.suggestedFilename(), bytes: readFileSync(path) };
  await file.delete();
  return result;
}

async function pdfText(bytes: Buffer): Promise<string> {
  const loading = getDocument({ data: new Uint8Array(bytes) });
  const pdf = await loading.promise;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    expect(viewport.width).toBeCloseTo(612);
    expect(viewport.height).toBeCloseTo(792);
    const content = await page.getTextContent();
    return content.items.map((item) => 'str' in item ? item.str : '').join(' ');
  } finally { await loading.destroy(); }
}

async function upload(page: Page, backup: Backup): Promise<void> {
  await page.locator('#backup-file').setInputFiles({
    name: 'backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(page.locator('#restore-options')).toBeVisible();
}

async function pdfLogoSize(bytes: Buffer): Promise<{ width: number; height: number }> {
  const loading = getDocument({ data: new Uint8Array(bytes) });
  const pdf = await loading.promise;
  try {
    const operators = await (await pdf.getPage(1)).getOperatorList();
    const index = operators.fnArray.indexOf(OPS.paintImageXObject);
    expect(index).toBeGreaterThanOrEqual(0);
    const args: unknown = operators.argsArray[index];
    if (!Array.isArray(args) || typeof args[1] !== 'number' || typeof args[2] !== 'number') {
      throw new Error('PDF did not contain a valid logo image.');
    }
    return { width: args[1], height: args[2] };
  } finally { await loading.destroy(); }
}

test('Vue-bound rows, live totals, reverted edits, and failed-save draft retention', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await createInvoice(page);
  await page.locator('[name="memo"]').fill('Live bound memo\nSecond line');
  await expect(page.locator('#preview-memo')).toHaveText('Live bound memo\nSecond line');
  await expect(page.locator('#invoice-pdf')).toBeDisabled();
  await page.locator('[name="memo"]').fill('Merci de votre confiance.');
  await expect(page.locator('#invoice-pdf')).toBeEnabled();
  await expect(page.locator('#preview-state')).toHaveText('Saved invoice');

  await page.locator('#add-item').click();
  const rows = page.locator('#items .item');
  await rows.nth(1).getByRole('textbox', { name: 'Item description', exact: true }).fill('Second item');
  await rows.nth(1).getByRole('textbox', { name: 'Item price', exact: true }).fill('10.005');
  await page.locator('#add-item').click();
  await rows.nth(2).getByRole('textbox', { name: 'Item description', exact: true }).fill('Third item');
  await rows.nth(2).getByRole('textbox', { name: 'Item quantity', exact: true }).fill('2');
  await rows.nth(2).getByRole('textbox', { name: 'Item price', exact: true }).fill('3');
  await expect(page.locator('#total')).toHaveText('$131.09');
  await expect(page.locator('#preview-total')).toHaveText('$131.09');
  await rows.nth(1).getByRole('textbox', { name: 'Item price', exact: true }).fill('invalid');
  await expect(page.locator('#total')).toHaveText('--');
  await expect(page.locator('#calculation-error')).toContainText('Unit price');
  await expect(rows.nth(1).locator('output')).toHaveText('--');
  await rows.nth(1).getByRole('textbox', { name: 'Item price', exact: true }).fill('10.005');
  await rows.first().getByRole('button', { name: 'Remove item' }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByRole('textbox', { name: 'Item description', exact: true })).toHaveValue('Second item');
  await rows.first().getByRole('textbox', { name: 'Item quantity', exact: true }).fill('2');
  await expect(page.locator('#preview-total')).toHaveText('$29.39');
  await expect(page.locator('#preview-items tr').nth(1)).toContainText('Third item');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await page.reload();
  await page.locator('#history button').click();
  await expect(page.locator('#total')).toHaveText('$29.39');
  await expect(rows).toHaveCount(2);

  await page.locator('#new-invoice').click();
  await page.locator('[name="number"]').fill('INV-1');
  await page.locator('[name="from"]').fill('Another business');
  await page.locator('[name="billTo"]').fill('Another client');
  await rows.first().getByRole('textbox', { name: 'Item description', exact: true }).fill('Retained draft item');
  await rows.first().getByRole('textbox', { name: 'Item price', exact: true }).fill('42');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('That invoice number is already in use.');
  await expect(page.locator('#save-status')).toContainText('Save failed');
  await expect(page.locator('#preview-total')).toHaveText('$42.00');
  await expect(rows.first().getByRole('textbox', { name: 'Item description', exact: true })).toHaveValue('Retained draft item');
  await page.locator('[name="number"]').fill('INV-2');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await page.locator('#open-defaults').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#defaults-dialog')).not.toBeVisible();
  await page.locator('#open-defaults').click();
  await expect(page.locator('#defaults-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close defaults' }).click();
  await expect(page.getByRole('note', { name: 'Browser storage warning' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('imports original version-1 backups with legacy defaults and immutable receipts', async ({ page }) => {
  const original = sampleBackup();
  const invoice = original.invoices[0]!;
  const receipt: Receipt = {
    id: 'original-receipt', invoiceId: invoice.id, number: 'ORIGINAL-REC',
    date: invoice.date, amount: 4000, method: 'Interac\nOriginal payment details',
    createdAt: invoice.updatedAt, snapshot: structuredClone(invoice),
    totals: calculate(invoice.items, invoice.taxRate), paidBefore: 0, balanceAfter: 7300,
  };
  const legacy = {
    version: 1, invoices: original.invoices, receipts: [receipt],
    defaults: { from: 'Original business', taxRate: '5' },
  };
  await page.goto('/');
  await expect(page.locator('#open-backup')).toBeEnabled();
  await page.locator('#open-backup').click();
  await page.locator('#backup-file').setInputFiles({
    name: 'original-astro-backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await expect(page.locator('#restore-options')).toBeVisible();
  page.on('dialog', (dialog) => dialog.accept());
  await download(page, '#replace-backup');
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await page.locator('#history button').click();
  await expect(page.locator('#total')).toHaveText('$113.00');
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $73.00 CAD');
  const pdf = await download(page, 'button[aria-label="Download receipt ORIGINAL-REC PDF"]');
  expect(await pdfText(pdf.bytes)).toContain('Original payment details');
  await page.locator('#open-backup').click();
  const roundTrip = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  expect(stable(roundTrip)).toBe(stable(readBackup(legacy)));
  await page.getByRole('button', { name: 'Close backup' }).click();
  await page.locator('#new-invoice').click();
  await expect(page.locator('[name="from"]')).toHaveValue('Original business');
  await expect(page.locator('[name="taxRate"]')).toHaveValue('5');
  await expect(page.locator('[name="paymentMethod"]')).toHaveValue('');
  await expect(page.locator('[name="memo"]')).toHaveValue('');
});

test('saved invoices, partial payments, credit, snapshots, errors, and real PDF downloads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await createInvoice(page);
  await expect(page.locator('#total')).toHaveText('$113.00');
  await payment(page, 'REC-1', '40');
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $73.00 CAD');
  await page.locator('[name="number"]').fill('INV-EDITED');
  await page.locator('[name="memo"]').fill('Edited after payment');
  await expect(page.locator('#invoice-pdf')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Record payment', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await payment(page, 'REC-2', '80');
  await expect(page.locator('#balance-badge')).toHaveText('Credit: $7.00 CAD');
  await expect(page.locator('.receipt-card').first()).toContainText('Invoice INV-1');

  const invoicePDF = await download(page, '#invoice-pdf');
  expect(invoicePDF.name).toBe('invoice-INV-EDITED.pdf');
  expect(await pdfText(invoicePDF.bytes)).toMatch(/Grand total:\s+\$113\.00 CAD/);
  const receiptPDF = await download(page, 'button[aria-label="Download receipt REC-1 PDF"]');
  const receiptText = await pdfText(receiptPDF.bytes);
  expect(receiptText).toContain('Invoice reference: INV-1');
  expect(receiptText).toContain('Atelier Érable');
  expect(receiptText).toContain('Amount received: $40.00 CAD');
  expect(receiptText).not.toContain('INV-EDITED');
  const creditPDF = await download(page, 'button[aria-label="Download receipt REC-2 PDF"]');
  expect(await pdfText(creditPDF.bytes)).toContain('Credit after this payment: $7.00 CAD');

  await page.reload();
  await page.locator('#history button').click();
  await expect(page.locator('#total')).toHaveText('$113.00');
  await expect(page.locator('.receipt-card')).toHaveCount(2);
  await payment(page, 'REC-1', '1');
  await expect(page.locator('#notice')).toHaveText('That receipt number is already in use.');
  await expect(page.locator('.receipt-card')).toHaveCount(2);
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#delete-invoice').click();
  await expect(page.locator('#notice')).toHaveText('Remove linked receipts before deleting this invoice.');
  await page.getByRole('button', { name: 'Delete receipt REC-1', exact: true }).click();
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $33.00 CAD');
  await page.getByRole('button', { name: 'Delete receipt REC-2', exact: true }).click();
  await page.locator('#delete-invoice').click();
  await expect(page.locator('#invoice-count')).toHaveText('0');
  expect(errors).toEqual([]);
});

test('backup merge/replace round trips, atomic conflicts, defaults, and responsive layout', async ({ page }) => {
  await page.goto('/');
  await createInvoice(page);
  await payment(page, 'REC-1', '40');
  await expect(page.locator('#balance-badge')).toContainText('$73.00');
  await page.locator('[name="memo"]').fill('Current memo differs from receipt snapshot');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await page.locator('#open-backup').click();
  const original = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  expect(original.receipts[0]!.snapshot.memo).toBe('Merci de votre confiance.');
  expect(original.invoices[0]!.memo).toContain('Current memo');
  const addition = structuredClone(original);
  addition.invoices.push({ ...addition.invoices[0]!, id: 'new-invoice', number: 'INV-2' });
  page.on('dialog', (dialog) => dialog.accept());
  await upload(page, addition);
  await page.locator('#merge-backup').click();
  await expect(page.locator('#notice')).toHaveText('Backup merged successfully.');
  await expect(page.locator('#invoice-count')).toHaveText('2');
  await page.locator('#open-backup').click();
  const merged = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  const conflict = structuredClone(original);
  conflict.invoices[0]!.memo = 'Conflicting content';
  await upload(page, conflict);
  await page.locator('#merge-backup').click();
  await expect(page.locator('#backup-error')).toContainText('ID conflict');
  const afterConflict = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  expect(stable(afterConflict)).toBe(stable(merged));
  await page.locator('#backup-file').setInputFiles({
    name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":2}'),
  });

  await expect(page.locator('#backup-error')).toContainText('Unsupported backup version');
  await expect(page.locator('#restore-options')).toBeHidden();
  await upload(page, original);
  const preRestore = await download(page, '#replace-backup');
  expect(preRestore.name).toContain('pre-restore');
  expect(readBackup(JSON.parse(preRestore.bytes.toString())).invoices).toHaveLength(2);
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await expect(page.locator('#invoice-count')).toHaveText('1');
  await page.locator('#open-backup').click();
  const restored = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  expect(stable(restored)).toBe(stable(original));
  await page.getByRole('button', { name: 'Close backup' }).click();
  await page.locator('#open-defaults').click();
  await page.locator('[name="defaultFrom"]').fill('Default business');
  await page.locator('[name="defaultTax"]').fill('5');
  await page.getByRole('button', { name: 'Save defaults' }).click();
  await page.locator('#new-invoice').click();
  await expect(page.locator('[name="from"]')).toHaveValue('Default business');
  await expect(page.locator('[name="taxRate"]')).toHaveValue('5');
  for (const width of [390, 701, 1151, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const bounds = await page.locator('#items .item').evaluate((row) => ({
      rowRight: row.getBoundingClientRect().right,
      childRight: Math.max(...Array.from(row.children).map((child) => child.getBoundingClientRect().right)),
    }));
    expect(bounds.childRight).toBeLessThanOrEqual(bounds.rowRight + 1);
  }
  await page.locator('#history button').click();
  await expect(page.locator('[name="from"]')).toHaveValue('Atelier Érable\nMontréal, QC');
  await expect(page.locator('[name="taxRate"]')).toHaveValue('13');
});

test('multiline business defaults, logo uploads, historical branding, and logo backup restore', async ({ page }) => {
  await page.goto('/');
  await createInvoice(page, 'LEGACY');
  const instructions = 'Interac e-Transfer\nUse the invoice number as your reference';
  const memo = 'Thank you for your business.\nPlease keep this invoice.';
  await page.locator('#open-defaults').click();
  await page.locator('[name="defaultPaymentMethod"]').fill(instructions);
  await page.locator('[name="defaultMemo"]').fill(memo);
  await page.locator('#logo-file').setInputFiles({
    name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>'),
  });
  await expect(page.locator('#defaults-error')).toHaveText('Choose a PNG or JPEG logo.');
  await page.locator('#logo-file').setInputFiles({
    name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  });
  await expect(page.locator('#defaults-error')).toContainText('no larger than 2 MB');
  await page.locator('#logo-file').setInputFiles({
    name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(sampleLogo().data.split(',')[1]!, 'base64'),
  });
  await expect(page.locator('#defaults-logo')).toBeVisible();
  await page.getByRole('button', { name: 'Save defaults', exact: true }).click();
  await page.locator('#new-invoice').click();
  await expect(page.locator('[name="paymentMethod"]')).toHaveValue(instructions);
  await expect(page.locator('[name="memo"]')).toHaveValue(memo);
  await expect(page.locator('#preview-logo')).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const title = await page.locator('.document-header h2').boundingBox();
    const logo = await page.locator('#preview-logo').boundingBox();
    if (!title || !logo) throw new Error('The preview title or logo is missing.');
    expect(logo.x).toBeGreaterThan(title.x + title.width);
    expect(logo.y).toBeCloseTo(title.y, 0);
  }
  await createInvoice(page, 'BRANDED', memo);
  const invoicePDF = await download(page, '#invoice-pdf');
  expect(await pdfLogoSize(invoicePDF.bytes)).toEqual({ width: 4, height: 2 });
  expect(await pdfText(invoicePDF.bytes)).toContain('Use the invoice number as your reference');
  await payment(page, 'BRANDED-REC', '40', 'Interac\nPayment confirmed manually');
  await expect(page.locator('#notice')).toContainText('Payment recorded.');

  await page.locator('#open-defaults').click();
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 500;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas available for the JPEG fixture.');
    context.fillStyle = '#306644';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  await page.locator('#logo-file').setInputFiles({
    name: 'wide.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64'),
  });
  await expect.poll(() => page.locator('#defaults-logo').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1024);
  expect(await page.locator('#defaults-logo').evaluate((image: HTMLImageElement) => image.naturalHeight)).toBe(256);
  await page.getByRole('button', { name: 'Save defaults', exact: true }).click();
  await page.reload();
  await page.locator('#history button').filter({ hasText: 'BRANDED' }).click();
  await expect.poll(() => page.locator('#preview-logo').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(4);
  await expect(page.locator('[name="memo"]')).toHaveValue(memo);
  await page.locator('#open-defaults').click();
  await page.locator('#remove-logo').click();
  await page.getByRole('button', { name: 'Save defaults', exact: true }).click();
  await page.locator('#new-invoice').click();
  await expect(page.locator('#preview-logo')).toBeHidden();
  await expect(page.locator('[name="paymentMethod"]')).toHaveValue(instructions);
  await page.locator('#history button').filter({ hasText: 'LEGACY' }).click();
  await expect(page.locator('#preview-logo')).toBeHidden();
  await expect(page.locator('[name="paymentMethod"]')).toHaveValue('');
  await expect(page.locator('[name="memo"]')).toHaveValue('Merci de votre confiance.');

  await page.locator('#open-backup').click();
  const backup = readBackup(JSON.parse((await download(page, '#export-backup')).bytes.toString()));
  expect(backup.defaults.logo).toBeUndefined();
  expect(backup.receipts[0]!.snapshot.logo?.width).toBe(4);
  page.on('dialog', (dialog) => dialog.accept());
  await upload(page, backup);
  await download(page, '#replace-backup');
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await page.locator('#history button').filter({ hasText: 'BRANDED' }).click();
  const receiptPDF = await download(page, 'button[aria-label="Download receipt BRANDED-REC PDF"]');
  expect(await pdfLogoSize(receiptPDF.bytes)).toEqual({ width: 4, height: 2 });
  expect(await pdfText(receiptPDF.bytes)).toContain('Payment confirmed manually');
});
