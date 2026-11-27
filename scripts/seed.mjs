import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fakerEN_CA as faker } from '@faker-js/faker';
import { runnerImport } from 'vite';

const { module: { calculate, initialDefaults, readBackup } } = await runnerImport(
  '/src/lib/documents.ts', { configFile: false },
);
const { values, positionals } = parseArgs({
  options: { overwrite: { type: 'boolean' } },
  allowPositionals: true,
});
if (positionals.length > 1) throw new Error('Usage: npm run seed -- [--overwrite] [output-path]');
const output = resolve(positionals[0] ?? 'duly-demo-backup.json');
faker.seed(42);
const dayMs = 24 * 60 * 60 * 1000;
const invoices = [];
const receipts = [];

for (let index = 1; index <= 50; index++) {
  const sequence = String(index).padStart(3, '0');
  const number = `DEMO-GEN-INV-${sequence}`;
  const issuedAt = faker.date.between({ from: '2026-09-01', to: '2026-11-30' }).getTime();
  const items = Array.from({ length: faker.number.int({ min: 1, max: 5 }) }, () => ({
    description: faker.commerce.productName(),
    quantity: String(faker.number.int({ min: 1, max: 8 })),
    price: faker.commerce.price({ min: 10, max: 250 }),
  }));
  const invoice = {
    id: `duly-seed-${number.toLowerCase()}`, number,
    date: new Date(issuedAt).toISOString().slice(0, 10),
    dueDate: new Date(issuedAt + 30 * dayMs).toISOString().slice(0, 10),
    updatedAt: new Date(issuedAt).toISOString(),
    from: 'Duly Demo Services\nToronto, ON',
    billTo: `${faker.company.name()}\n${faker.location.city()}, ${faker.location.state({ abbreviated: true })}`,
    items,
    taxRate: '13',
    paymentMethod: 'Interac e-Transfer',
    memo: 'Sample data for development only.',
  };
  invoices.push(invoice);

  const totals = calculate(invoice.items, invoice.taxRate);
  const paymentCount = faker.number.int({ min: 0, max: 3 });
  const payInFull = faker.datatype.boolean();
  let paidBefore = 0;
  for (let payment = 1; payment <= paymentCount; payment++) {
    const remaining = totals.total - paidBefore;
    const amount = payment === paymentCount && payInFull
      ? remaining
      : faker.number.int({ min: 1, max: Math.floor(remaining / 2) });
    const receiptNumber = `DEMO-GEN-REC-${sequence}-${payment}`;
    const createdAt = new Date(issuedAt + payment * 7 * dayMs).toISOString();
    receipts.push({
      id: `duly-seed-${receiptNumber.toLowerCase()}`, invoiceId: invoice.id, number: receiptNumber,
      date: createdAt.slice(0, 10), createdAt, method: invoice.paymentMethod,
      snapshot: invoice, totals, amount, paidBefore, balanceAfter: remaining - amount,
    });
    paidBefore += amount;
  }
}

const backup = readBackup({ version: 1, invoices, receipts, defaults: initialDefaults });
try {
  await writeFile(output, `${JSON.stringify(backup, null, 2)}\n`, { flag: values.overwrite ? 'w' : 'wx' });
  console.log(`Wrote ${backup.invoices.length} demo invoices and ${backup.receipts.length} receipts to ${output}`);
  console.log('In Duly, open Backup & restore, upload this file, and select Merge. Choose Keep current defaults if prompted.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.error(`Output already exists: ${output}\nChoose a different output path or rerun with --overwrite to replace it.`);
  process.exitCode = 1;
}
