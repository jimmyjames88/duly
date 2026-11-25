import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { calculate, money, type Invoice, type Receipt } from './documents';
import { PDF_FILE, saveFile } from './download';
import { isTauri } from './host';
import { readLogo } from './logos';

export interface FontData { regular: string; bold: string }
const MARGIN = 16;
const BOTTOM = 258;
const INK: [number, number, number] = [34, 59, 61];
const MUTED: [number, number, number] = [100, 119, 119];
const LINE: [number, number, number] = [223, 228, 221];
let fontsPromise: Promise<FontData> | undefined;

async function fetchFont(name: string): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}fonts/${name}`);
  if (!response.ok) throw new Error(`Cannot load the PDF font (${response.status}). Please retry.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function loadFonts(): Promise<FontData> {
  fontsPromise ??= Promise.all([fetchFont('Lato-Regular.ttf'), fetchFont('Lato-Bold.ttf')])
    .then(([regular, bold]) => ({ regular, bold }));
  try { return await fontsPromise; }
  catch (error) { fontsPromise = undefined; throw error; }
}

function isFontMetadata(value: unknown): value is { characterToGlyph(code: number): number } {
  return value !== null && typeof value === 'object' &&
    'characterToGlyph' in value && typeof value.characterToGlyph === 'function';
}

export function safeFilename(kind: string, number: string): string {
  return `${kind}-${number.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}.pdf`;
}

export function createPDF(invoice: Invoice, fonts: FontData, receipt?: Receipt): jsPDF {
  if (receipt) invoice = receipt.snapshot;
  const totals = receipt?.totals ?? calculate(invoice.items, invoice.taxRate);
  const doc = new jsPDF({ unit: 'mm', format: 'letter', compress: true });
  doc.addFileToVFS('Lato-Regular.ttf', fonts.regular);
  doc.addFont('Lato-Regular.ttf', 'Lato', 'normal');
  doc.addFileToVFS('Lato-Bold.ttf', fonts.bold);
  doc.addFont('Lato-Bold.ttf', 'Lato', 'bold');
  doc.setFont('Lato');
  const metadata: unknown = doc.getFont().metadata;
  if (!isFontMetadata(metadata)) throw new Error('The PDF font could not be initialized.');
  const fontMetadata = metadata;
  function printable(value: string): string {
    const text = value.replace(/\t/g, '    ').normalize('NFC');
    for (const character of text) {
      if (character !== '\n' && character !== '\r' && !fontMetadata.characterToGlyph(character.codePointAt(0)!)) {
        throw new Error(`The PDF font does not support "${character}". Replace that character before exporting.`);
      }
    }
    return text;
  }
  const width = doc.internal.pageSize.getWidth() - MARGIN * 2;
  doc.setProperties({
    title: `${receipt ? 'Receipt' : 'Invoice'} ${printable(receipt?.number ?? invoice.number)}`,
    creator: 'Invoice Maker',
  });
  let y = MARGIN;
  let logoBottom = MARGIN;
  const logo = readLogo(invoice.logo);
  if (logo) {
    const scale = Math.min(52 / logo.width, 24 / logo.height);
    const height = logo.height * scale;
    const logoWidth = logo.width * scale;
    doc.addImage(logo.data, 'PNG', doc.internal.pageSize.getWidth() - MARGIN - logoWidth, y, logoWidth, height);
    logoBottom = y + height + 5;
  }
  function room(height: number): void {
    if (y + height > BOTTOM) { doc.addPage(); y = MARGIN; }
  }
  function text(value: string, size = 10, bold = false, color: [number, number, number] = INK): void {
    doc.setFont('Lato', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines: string[] = doc.splitTextToSize(printable(value), width);
    const step = size * 0.45;
    for (const line of lines) {
      room(step);
      doc.text(line, MARGIN, y + step);
      y += step;
    }
    y += 3;
  }
  // FROM and BILL TO side by side, matching the live preview's two-column layout.
  function parties(fromValue: string, billToValue: string): void {
    const gap = 8;
    const columnWidth = (width - gap) / 2;
    const rightX = MARGIN + columnWidth + gap;
    doc.setFont('Lato', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    const labelStep = 8 * 0.45;
    room(labelStep);
    doc.text('FROM', MARGIN, y + labelStep);
    doc.text('BILL TO', rightX, y + labelStep);
    y += labelStep + 2;
    doc.setFont('Lato', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(INK[0], INK[1], INK[2]);
    const left: string[] = doc.splitTextToSize(printable(fromValue), columnWidth);
    const right: string[] = doc.splitTextToSize(printable(billToValue), columnWidth);
    const step = 10 * 0.45;
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
      room(step);
      const leftLine = left[index];
      const rightLine = right[index];
      if (leftLine) doc.text(leftLine, MARGIN, y + step);
      if (rightLine) doc.text(rightLine, rightX, y + step);
      y += step;
    }
    y += 4;
  }
  // Full-width label/value rows, matching the live preview's totals block.
  function totalRow(label: string, value: string, size = 10, bold = false): void {
    doc.setFont('Lato', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(INK[0], INK[1], INK[2]);
    const step = size * 0.45;
    room(step);
    doc.text(printable(label), MARGIN, y + step);
    doc.text(printable(value), MARGIN + width, y + step, { align: 'right' });
    y += step + 3;
  }
  text(receipt ? 'PAYMENT RECEIPT' : 'INVOICE', 24, true);
  y = Math.max(y, logoBottom);
  text(`Number: ${receipt?.number ?? invoice.number}`, 12, true);
  if (receipt) {
    text(`Date: ${receipt.date}`, 10, false, MUTED);
    text(`Invoice reference: ${invoice.number}`, 10, false, MUTED);
  } else {
    text(`Date: ${invoice.date}   |   Due: ${invoice.dueDate}`, 10, false, MUTED);
  }
  parties(invoice.from, invoice.billTo);
  room(22);
  autoTable(doc, {
    startY: y,
    margin: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 22 },
    head: [['Description', 'Qty', 'Unit price (CAD)', 'Total (CAD)']],
    body: invoice.items.map((item, index) => [
      printable(item.description), item.quantity,
      new Intl.NumberFormat('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Number(item.price)),
      money(totals.lines[index]!),
    ]),
    styles: { font: 'Lato', fontSize: 9, cellPadding: 3, overflow: 'linebreak', textColor: INK },
    headStyles: { fillColor: INK, textColor: 255 },
    bodyStyles: { lineWidth: { bottom: 0.2 }, lineColor: [233, 236, 230] },
    columnStyles: { 0: { cellWidth: width * 0.48 }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    didParseCell(data) {
      if (data.section === 'head') data.cell.styles.halign = data.column.index === 0 ? 'left' : 'right';
    },
    showHead: 'everyPage',
    didDrawPage(data) { y = (data.cursor?.y ?? MARGIN) + 6; },
  });
  totalRow('Subtotal', money(totals.subtotal));
  totalRow(`Tax (${invoice.taxRate}%)`, money(totals.tax));
  room(9);
  doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
  doc.line(MARGIN, y + 1, MARGIN + width, y + 1);
  y += 2;
  totalRow('Grand total:', `${money(totals.total)} CAD`, 13, true);
  if (receipt) {
    text(`Amount received: ${money(receipt.amount)} CAD`, 13, true);
    text(`Payment method: ${receipt.method}`);
    text(`Previous payments: ${money(receipt.paidBefore)}`);
    text(`${receipt.balanceAfter < 0 ? 'Credit after this payment' : 'Balance after this payment'}: ${money(Math.abs(receipt.balanceAfter))} CAD`, 11, true);
    text('This receipt acknowledges only the amount received above. Invoice details and balance reflect the time this receipt was recorded.', 9);
  } else if (invoice.paymentMethod) {
    text(`Payment method: ${invoice.paymentMethod}`, 10, false, MUTED);
  }
  if (invoice.memo) { text('MEMO', 8, true, MUTED); text(invoice.memo); }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('Lato', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(90);
    doc.text(`CAD  |  ${receipt ? 'Receipt' : 'Invoice'}  |  Page ${page} of ${pages}`, MARGIN, 270);
  }
  return doc;
}

/** Delivers a finished PDF to the user; returns false when a native save dialog is cancelled. */
async function deliver(doc: jsPDF, filename: string): Promise<boolean> {
  if (isTauri()) return saveFile(doc.output('arraybuffer'), filename, PDF_FILE);
  await doc.save(filename, { returnPromise: true });
  return true;
}

export async function downloadInvoice(invoice: Invoice): Promise<boolean> {
  return deliver(createPDF(invoice, await loadFonts()), safeFilename('invoice', invoice.number));
}

export async function downloadReceipt(receipt: Receipt): Promise<boolean> {
  return deliver(createPDF(receipt.snapshot, await loadFonts(), receipt), safeFilename('receipt', receipt.number));
}
