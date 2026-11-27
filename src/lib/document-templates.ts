export const documentTemplates = {
  classic: { label: 'Classic', description: 'The original layout' },
  modern: { label: 'Modern', description: 'Split header with a details panel' },
  minimal: { label: 'Minimal', description: 'Monochrome metadata strip and compact totals' },
} as const;

export type DocumentTemplate = keyof typeof documentTemplates;
export const defaultDocumentTemplate: DocumentTemplate = 'classic';

export function readDocumentTemplate(value: unknown): DocumentTemplate {
  if (value === 'classic' || value === 'modern' || value === 'minimal') return value;
  throw new Error('Unrecognized document template. Choose Classic, Modern, or Minimal.');
}
