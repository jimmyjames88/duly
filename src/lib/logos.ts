export interface Logo {
  data: string;
  width: number;
  height: number;
}

const PREFIX = 'data:image/png;base64,';
const MAX_STORED_BYTES = 512 * 1024;

export function readLogo(value: unknown): Logo | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' ||
      !('data' in value) || typeof value.data !== 'string' ||
      !('width' in value) || typeof value.width !== 'number' ||
      !('height' in value) || typeof value.height !== 'number') {
    throw new Error('Logo must contain a PNG image and its dimensions.');
  }
  const { data, width, height } = value;
  if (!data.startsWith(PREFIX) || data.length > PREFIX.length + Math.ceil(MAX_STORED_BYTES / 3) * 4 ||
      !/^data:image\/png;base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    throw new Error('Stored logo must be a PNG image no larger than 512 KB. Choose a smaller or simpler logo.');
  }
  const payload = data.slice(PREFIX.length);
  const byteLength = payload.length / 4 * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
  if (byteLength > MAX_STORED_BYTES) throw new Error('Stored logo must be no larger than 512 KB.');
  const header = atob(data.slice(PREFIX.length, PREFIX.length + 44));
  function dimension(offset: number): number {
    let result = 0;
    for (let index = offset; index < offset + 4; index++) result = result * 256 + header.charCodeAt(index);
    return result;
  }
  if (header.slice(0, 8) !== '\x89PNG\r\n\x1a\n' || header.slice(12, 16) !== 'IHDR' ||
      !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 1024 || height > 1024 ||
      width !== dimension(16) || height !== dimension(20)) {
    throw new Error('Logo has invalid PNG dimensions. Upload a valid PNG or JPEG image.');
  }
  return { data, width, height };
}

export async function uploadLogo(file: File): Promise<Logo> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) {
    throw new Error('Choose a PNG or JPEG logo.');
  }
  if (file.size > 2 * 1024 * 1024) throw new Error('Logo upload must be no larger than 2 MB.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch (error) {
    throw new Error(`Cannot decode the logo image: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 16_000_000) {
      throw new Error('Logo must be a valid image with no more than 16 million pixels.');
    }
    const scale = Math.min(1, 1024 / bitmap.width, 1024 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot prepare the logo image.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const logo = readLogo({ data: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height });
    if (!logo) throw new Error('The logo image could not be prepared.');
    return logo;
  } finally { bitmap.close(); }
}
