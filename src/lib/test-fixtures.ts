import { initialDefaults, type Backup, type Invoice } from './documents';
import type { Logo } from './logos';

export function sampleLogo(): Logo {
  return {
    data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEUlEQVR4nGOQS7H5j4wZ0AUA4p4N6ff94BsAAAAASUVORK5CYII=',
    width: 4, height: 2,
  };
}

export function sampleInvoice(number = 'INV-1', id = 'invoice-1'): Invoice {
  return {
    id, number, updatedAt: '2026-11-25T12:00:00.000Z',
    date: '2026-11-25', dueDate: '2026-12-25',
    from: 'Atelier Érable\nMontréal', billTo: 'Client\nToronto',
    items: [{ description: 'Consulting', quantity: '2.5', price: '40' }],
    taxRate: '13', paymentMethod: 'Interac', memo: 'Thank you.',
  };
}

export function sampleBackup(): Backup {
  return { version: 1, invoices: [sampleInvoice()], receipts: [], defaults: { ...initialDefaults } };
}
