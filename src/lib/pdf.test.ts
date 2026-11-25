import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { calculate, type Receipt } from './documents';
import { createPDF, type FontData } from './pdf';
import { sampleInvoice, sampleLogo } from './test-fixtures';

const fonts: FontData = {
  regular: readFileSync('public\\fonts\\Lato-Regular.ttf', 'base64'),
  bold: readFileSync('public\\fonts\\Lato-Bold.ttf', 'base64'),
};

async function inspectPDF(bytes: ArrayBuffer): Promise<{ pages: number; text: string; images: number }> {
  const loading = getDocument({ data: new Uint8Array(bytes) });
  const pdf = await loading.promise;
  const allText: string[] = [];
  let images = 0;
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      expect(viewport.width).toBeCloseTo(612);
      expect(viewport.height).toBeCloseTo(792);
      const content = await page.getTextContent();
      const operators = await page.getOperatorList();
      images += operators.fnArray.filter((operator) => operator === OPS.paintImageXObject).length;
      for (const item of content.items) {
        if ('str' in item) {
          allText.push(item.str);
          expect(item.transform[5]).toBeGreaterThan(15);
          expect(item.transform[5]).toBeLessThan(760);
        }
      }
    }
    return { pages: pdf.numPages, text: allText.join(' '), images };
  } finally { await loading.destroy(); }
}

describe('Letter PDF documents', () => {
  it('positions invoice and receipt logos at the top right beside the title, above document details', async () => {
    const invoice = { ...sampleInvoice(), logo: sampleLogo() };
    const receipt: Receipt = {
      id: 'receipt', invoiceId: invoice.id, number: 'REC-1', date: invoice.date,
      amount: 4000, method: 'Interac', createdAt: invoice.updatedAt,
      snapshot: invoice, totals: calculate(invoice.items, invoice.taxRate), paidBefore: 0, balanceAfter: 7300,
    };
    for (const payment of [undefined, receipt]) {
      const loading = getDocument({ data: new Uint8Array(createPDF(invoice, fonts, payment).output('arraybuffer')) });
      const pdf = await loading.promise;
      try {
        const page = await pdf.getPage(1);
        const operators = await page.getOperatorList();
        let placement: number[] | undefined;
        for (let index = 0; index < operators.fnArray.length; index++) {
          if (operators.fnArray[index] === OPS.transform) {
            const args: unknown = operators.argsArray[index];
            if (Array.isArray(args) && args.length === 6 && args.every((value) => typeof value === 'number')) {
              placement = args;
            }
          }
          if (operators.fnArray[index] === OPS.paintImageXObject) break;
        }
        if (!placement) throw new Error('The PDF logo placement is missing.');
        const content = await page.getTextContent();
        const title = content.items.find((item) => 'str' in item && item.str === (payment ? 'PAYMENT RECEIPT' : 'INVOICE'));
        const number = content.items.find((item) => 'str' in item && item.str.startsWith('Number:'));
        if (!title || !('str' in title) || !number || !('str' in number)) throw new Error('PDF header text is missing.');
        expect(placement[4]).toBeGreaterThan(title.transform[4] + title.width);
        expect(title.transform[5]).toBeGreaterThan(placement[5]!);
        expect(title.transform[5]).toBeLessThan(placement[5]! + placement[3]!);
        expect(placement[4]! + placement[0]!).toBeCloseTo(612 - 16 * 72 / 25.4, 1);
        expect(number.transform[5] + number.height).toBeLessThan(placement[5]!);
      } finally { await loading.destroy(); }
    }
  });

  it('produces selectable, accented text and exact invoice totals across multiple pages', async () => {
    const invoice = sampleInvoice();
    invoice.from = Array(40).fill('Atelier Érable, Montréal').join('\n');
    invoice.items = Array.from({ length: 65 }, (_, i) => ({
      description: `Service-${i} : révision et conception pour notre clientèle.`, quantity: '0.5', price: '0.01',
    }));
    invoice.memo = `${Array(90).fill('Merci de votre confiance.').join('\n')}\nEnd-of-memo`;
    const result = await inspectPDF(createPDF(invoice, fonts).output('arraybuffer'));
    expect(result.pages).toBeGreaterThanOrEqual(5);
    expect(result.text).toContain('Atelier Érable, Montréal');
    expect(result.text).toContain('Service-0');
    expect(result.text).toContain('Service-64');
    expect(result.text).toContain('End-of-memo');
    expect(result.text).toMatch(/Grand total:\s+\$0\.73 CAD/);
    expect(result.text.match(/Unit price/g)?.length).toBeGreaterThan(1);
  });

  it('uses the historical invoice snapshot for partial-payment and credit receipts', async () => {
    const snapshot = sampleInvoice();
    snapshot.logo = sampleLogo();
    snapshot.paymentMethod = 'Interac\nInvoice instructions';
    const receipt: Receipt = {
      id: 'receipt', invoiceId: snapshot.id, number: 'REC-1', date: snapshot.date,
      amount: 4000, method: 'Interac\nPayment confirmation', createdAt: snapshot.updatedAt,
      snapshot, totals: calculate(snapshot.items, snapshot.taxRate), paidBefore: 0, balanceAfter: 7300,
    };
    const current = { ...snapshot, logo: undefined, number: 'CHANGED-INVOICE', memo: 'Changed memo' };
    const invoicePDF = await inspectPDF(createPDF(snapshot, fonts).output('arraybuffer'));
    expect(invoicePDF.images).toBe(1);
    expect(invoicePDF.text).toContain('Invoice instructions');
    const partial = await inspectPDF(createPDF(current, fonts, receipt).output('arraybuffer'));
    expect(partial.text).toContain('Invoice reference: INV-1');
    expect(partial.text).toContain('Amount received: $40.00 CAD');
    expect(partial.text).toContain('Balance after this payment: $73.00 CAD');
    expect(partial.text).not.toContain('CHANGED-INVOICE');
    expect(partial.text).toContain('Payment confirmation');
    expect(partial.images).toBe(1);
    receipt.amount = 12000;
    receipt.balanceAfter = -700;
    const credit = await inspectPDF(createPDF(current, fonts, receipt).output('arraybuffer'));
    expect(credit.text).toContain('Credit after this payment: $7.00 CAD');
  });

  it('reports unsupported glyphs instead of silently corrupting document text', () => {
    expect(() => createPDF({ ...sampleInvoice(), memo: 'Invoice 😀' }, fonts)).toThrow('does not support');
  });
});
