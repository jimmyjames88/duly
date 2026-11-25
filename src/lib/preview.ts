import { calculate, money, type InvoiceFields, type Totals } from './documents';

export interface PreviewState {
  totals?: Totals;
  lines: { text: string; error: string }[];
  error: string;
}

export function calculatePreview(invoice: InvoiceFields): PreviewState {
  try {
    const totals = calculate(invoice.items, invoice.taxRate);
    return { totals, lines: totals.lines.map((value) => ({ text: money(value), error: '' })), error: '' };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      lines: invoice.items.map((item) => {
        try { return { text: money(calculate([item], '0').total), error: '' }; }
        catch (lineError) {
          return { text: '--', error: lineError instanceof Error ? lineError.message : String(lineError) };
        }
      }),
    };
  }
}
