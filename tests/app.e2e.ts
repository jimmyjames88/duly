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

async function printDocument(page: Page, button: string, number: string): Promise<Buffer> {
  // Headless Chromium renders the print CSS via page.pdf(), not an OS dialog.
  await page.evaluate(() => {
    delete document.body.dataset.printed;
    window.print = () => {
      document.body.dataset.printed = document.querySelector('[data-printable="true"] #preview-number')?.textContent ?? '';
    };
  });
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-printed', number);
  return page.pdf({ preferCSSPageSize: true });
}

async function pdfPages(bytes: Buffer): Promise<string[]> {
  const loading = getDocument({ data: new Uint8Array(bytes) });
  const pdf = await loading.promise;
  try {
    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      expect(viewport.width).toBeCloseTo(612);
      expect(viewport.height).toBeCloseTo(792);
      const content = await page.getTextContent();
      if (index === 1) {
        const title = content.items.find((item) => 'str' in item && /^(INVOICE|PAYMENT RECEIPT)$/.test(item.str));
        if (!title || !('transform' in title)) throw new Error('The printable document title is missing.');
        expect(Math.abs(title.transform[4] - 43.2)).toBeLessThan(1);
      }
      pages.push(content.items.map((item) => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' '));
    }
    return pages;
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
  await expect(page.locator('#invoice-print')).toBeDisabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('[data-document]')).toBeHidden();
  await expect(page.getByText('Save the invoice before printing.')).toBeVisible();
  await page.emulateMedia({ media: null });
  await page.locator('[name="memo"]').fill('Merci de votre confiance.');
  await expect(page.locator('#invoice-print')).toBeEnabled();
  await expect(page.locator('#preview-state')).toHaveText('Saved invoice');

  await page.locator('#add-item').click();
  const rows = page.locator('[data-item-row]');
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
  await page.getByRole('radio', { name: 'Use backup defaults' }).check();
  page.on('dialog', (dialog) => dialog.accept());
  await download(page, '#replace-backup');
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await page.locator('#history button').click();
  await expect(page.locator('#total')).toHaveText('$113.00');
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $73.00');
  await page.getByRole('button', { name: 'View receipt ORIGINAL-REC', exact: true }).click();
  await expect(page.locator('#preview-method')).toContainText('Original payment details');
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

test('prints saved invoices and immutable receipt snapshots without workspace controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await createInvoice(page);
  await expect(page.locator('#total')).toHaveText('$113.00');
  await payment(page, 'REC-1', '40');
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $73.00');
  await page.locator('[name="number"]').fill('INV-EDITED');
  await page.locator('[name="memo"]').fill('Edited after payment');
  await expect(page.locator('#invoice-print')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Record payment', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await payment(page, 'REC-2', '80');
  await expect(page.locator('#balance-badge')).toHaveText('Credit: $7.00');
  await expect(page.locator('[data-receipt-row]').first()).toContainText('Invoice INV-1');

  await page.getByRole('button', { name: 'View receipt REC-1', exact: true }).click();
  const [receiptText] = await pdfPages(await printDocument(page, 'Print receipt', 'REC-1'));
  expect(receiptText).toContain('Invoice reference: INV-1');
  expect(receiptText).toContain('Atelier Érable');
  expect(receiptText).toContain('Amount received: $40.00');
  expect(receiptText).toContain('Balance after this payment: $73.00');
  expect(receiptText).toContain('Merci de votre confiance.');
  expect(receiptText).not.toContain('INV-EDITED');
  await page.getByRole('button', { name: 'View receipt REC-2', exact: true }).click();
  await expect(page.locator('[data-document]')).toContainText('Credit after this payment: $7.00');
  const [invoiceText] = await pdfPages(await printDocument(page, 'Print invoice', 'INV-EDITED'));
  expect(invoiceText).toContain('Total $113.00');
  expect(invoiceText).toContain('Edited after payment');
  expect(invoiceText).not.toMatch(/Your invoice workspace|Print invoice|Receipt preview|REC-2/);

  await page.reload();
  await page.locator('#history button').click();
  await expect(page.locator('#total')).toHaveText('$113.00');
  await expect(page.locator('[data-receipt-row]')).toHaveCount(2);
  await payment(page, 'REC-1', '1');
  await expect(page.locator('#notice')).toHaveText('That receipt number is already in use.');
  await expect(page.locator('[data-receipt-row]')).toHaveCount(2);
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#delete-invoice').click();
  await expect(page.locator('#notice')).toHaveText('Remove linked receipts before deleting this invoice.');
  await page.getByRole('button', { name: 'Delete receipt REC-1', exact: true }).click();
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $33.00');
  await page.getByRole('button', { name: 'Delete receipt REC-2', exact: true }).click();
  await page.locator('#delete-invoice').click();
  await expect(page.locator('#invoice-count')).toHaveText('0');
  expect(errors).toEqual([]);
});

test('chooses differing business defaults before merging or replacing records', async ({ page }) => {
  await page.goto('/');
  await createInvoice(page);
  const backup = sampleBackup();
  backup.invoices[0]!.number = 'IMPORTED';
  backup.defaults = { ...backup.defaults, from: 'Backup business', taxRate: '5' };
  await page.locator('#open-backup').click();
  await upload(page, backup);
  const keep = page.getByRole('radio', { name: 'Keep current defaults' });
  const useBackup = page.getByRole('radio', { name: 'Use backup defaults' });
  await expect(page.getByText('From: Backup business')).toBeVisible();
  await expect(page.locator('#merge-backup')).toBeDisabled();
  await expect(page.locator('#replace-backup')).toBeDisabled();
  await keep.check();
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.locator('#merge-backup').click();
  await expect(page.locator('#invoice-count')).toHaveText('1');
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#merge-backup').click();
  await expect(page.locator('#invoice-count')).toHaveText('2');
  await expect(page.locator('[name="from"]')).toHaveValue('');

  await page.locator('#open-backup').click();
  await upload(page, backup);
  await expect(keep).not.toBeChecked();
  await useBackup.check();
  await download(page, '#replace-backup');
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await expect(page.locator('#invoice-count')).toHaveText('1');
  await expect(page.locator('[name="from"]')).toHaveValue('Backup business');
  await expect(page.locator('[name="taxRate"]')).toHaveValue('5');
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
  for (const width of [390, 700, 701, 1150, 1151, 1449, 1450]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const bounds = await page.locator('[data-item-row]').evaluate((row) => ({
      rowRight: row.getBoundingClientRect().right,
      childRight: Math.max(...Array.from(row.children).map((child) => child.getBoundingClientRect().right)),
    }));
    expect(bounds.childRight).toBeLessThanOrEqual(bounds.rowRight + 1);
    await expect(page.getByRole('region', { name: 'Live preview' })).toHaveCSS('position', width <= 1150 ? 'static' : 'sticky');
    await expect(page.getByRole('region', { name: 'New invoice' })).toHaveCSS('padding-left', width <= 700 ? '14px' : '24px');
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
    const title = await page.locator('[data-document] h2').boundingBox();
    const logo = await page.locator('#preview-logo').boundingBox();
    if (!title || !logo) throw new Error('The preview title or logo is missing.');
    expect(logo.x).toBeGreaterThan(title.x + title.width);
    expect(logo.y).toBeCloseTo(title.y, 0);
  }
  await createInvoice(page, 'BRANDED', memo);
  const invoicePDF = await printDocument(page, 'Print invoice', 'BRANDED');
  expect(await pdfLogoSize(invoicePDF)).toEqual({ width: 4, height: 2 });
  expect((await pdfPages(invoicePDF))[0]).toContain('Use the invoice number as your reference');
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
  await page.getByRole('button', { name: 'View receipt BRANDED-REC', exact: true }).click();
  const receiptPDF = await printDocument(page, 'Print receipt', 'BRANDED-REC');
  expect(await pdfLogoSize(receiptPDF)).toEqual({ width: 4, height: 2 });
  expect((await pdfPages(receiptPDF))[0]).toContain('Payment confirmed manually');
});

test('expenses use their entered tax and survive saving, receipt snapshots, printing, and backup restore', async ({ page }) => {
  await page.goto('/');
  await createInvoice(page);
  await page.getByRole('button', { name: '+ Add expense' }).click();
  const description = page.getByRole('textbox', { name: 'Expense description' });
  await expect(description).toBeFocused();
  await description.fill('Client parking');
  await page.getByRole('textbox', { name: 'Expense subtotal' }).fill('5.00');
  const expenseTax = page.getByRole('textbox', { name: 'Expense tax' });
  await expenseTax.fill('0.251');
  await expect(page.locator('#calculation-error')).toContainText('Expense tax');
  await expect(page.locator('#preview-total')).toHaveText('--');
  await expenseTax.fill('0.25');
  const row = page.getByRole('row').filter({ hasText: 'Client parking' });
  await expect(row).toContainText('$5.25');
  await expect(page.locator('#preview-subtotal')).toHaveText('$105.00');
  await expect(page.locator('#preview-tax')).toHaveText('$13.25');
  await expect(page.locator('#preview-total')).toHaveText('$118.25');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await payment(page, 'REC-EXP', '40');
  await expect(page.locator('#balance-badge')).toHaveText('Balance: $78.25');

  await expenseTax.fill('1.00');
  await page.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await expect(page.locator('#notice')).toHaveText('Invoice saved locally.');
  await page.locator('#open-backup').click();
  const exported = await download(page, '#export-backup');
  const backup = readBackup(JSON.parse(exported.bytes.toString()));
  await upload(page, backup);
  page.on('dialog', (dialog) => dialog.accept());
  await download(page, '#replace-backup');
  await expect(page.locator('#notice')).toContainText('All local records replaced.');
  await page.locator('#history button').click();
  await expect(expenseTax).toHaveValue('1.00');
  await expect(page.locator('#preview-total')).toHaveText('$119.00');
  await page.getByRole('button', { name: 'View receipt REC-EXP' }).click();
  await expect(row).toContainText('Tax: 0.25');
  const [printed] = await pdfPages(await printDocument(page, 'Print receipt', 'REC-EXP'));
  expect(printed).toContain('Client parking');
  expect(printed).toContain('Subtotal: 5.00 Tax: 0.25 $5.25');
  expect(printed).toContain('Balance after this payment: $78.25');
});

test('long invoices print across Letter pages with repeated table headers and no clipped text', async ({ page }) => {
  const backup = sampleBackup();
  const invoice = backup.invoices[0]!;
  invoice.from += `\n${'Address detail\n'.repeat(65)}End of address`;
  invoice.items = Array.from({ length: 70 }, (_, index) => ({
    description: `Service ${index + 1}`, quantity: '1', price: '2',
  }));
  invoice.items[25]!.description += `\n${'Long description\n'.repeat(80)}End of long description`;
  invoice.memo = `Start of memo\n${'Memo detail\n'.repeat(80)}End of memo`;
  await page.goto('/');
  await page.locator('#open-backup').click();
  await upload(page, backup);
  page.on('dialog', (dialog) => dialog.accept());
  await download(page, '#replace-backup');
  await page.locator('#history button').click();
  const pages = await pdfPages(await printDocument(page, 'Print invoice', invoice.number));
  expect(pages.length).toBeGreaterThan(2);
  expect(pages.filter((text) => text.includes('Description Qty Price Total')).length).toBeGreaterThan(1);
  const text = pages.join(' ');
  expect(text.match(/Address detail/g)).toHaveLength(65);
  expect(text).toContain('End of address');
  expect(text.match(/Long description/g)).toHaveLength(80);
  expect(text.match(/Memo detail/g)).toHaveLength(80);
  expect(text).toContain('End of long description');
  expect(text).toContain('Service 70');
  expect(text).toContain('Total $158.20');
  expect(text).toContain('End of memo');
});
