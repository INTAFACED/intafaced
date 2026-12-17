const MAX_ATTACH_BYTES = 24 * 1024 * 1024;
export type AttachRead =
  { ok: true; contentType: string; bodyBase64: string; byteLength: number } | { ok: false; reason: 'empty' | 'unreadable' | 'tooLarge' };

export async function readAttachment(file: Blob): Promise<AttachRead> {
  if (file.size === 0) return { ok: false, reason: 'empty' };
  if (file.size > MAX_ATTACH_BYTES) return { ok: false, reason: 'tooLarge' };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return { ok: true, contentType: file.type || 'application/octet-stream', bodyBase64: btoa(binary), byteLength: bytes.length };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
}
