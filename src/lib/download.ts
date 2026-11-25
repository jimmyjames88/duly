import { isTauri } from './host';

export interface FileKind {
  /** Filter label shown in the native save dialog. */
  name: string;
  extension: string;
  mime: string;
}

export const PDF_FILE: FileKind = { name: 'PDF document', extension: 'pdf', mime: 'application/pdf' };
export const JSON_FILE: FileKind = { name: 'JSON backup', extension: 'json', mime: 'application/json' };

/**
 * Saves bytes to a user-chosen location. Uses a native dialog inside Tauri
 * (blob-anchor downloads are unreliable in desktop/mobile webviews) and the
 * browser download mechanism otherwise.
 *
 * Returns false when the user cancels the native dialog.
 */
export async function saveFile(data: Uint8Array | ArrayBuffer, suggestedName: string, kind: FileKind): Promise<boolean> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({
      defaultPath: suggestedName,
      filters: [{ name: kind.name, extensions: [kind.extension] }],
    });
    if (!path) return false;
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    await writeFile(path, bytes);
    return true;
  }
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: kind.mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
