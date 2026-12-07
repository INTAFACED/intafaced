import { describe, expect, it } from 'vitest';
import { readAttachment } from './support-attach';

describe('reading a file to attach', () => {
  it('turns the bytes into base64 and keeps the type the browser reported', async () => {
    const read = await readAttachment(new Blob([new Uint8Array([104, 105, 33])], { type: 'image/png' }));
    expect(read).toEqual({ ok: true, contentType: 'image/png', bodyBase64: 'aGkh', byteLength: 3 });
  });

  it('refuses a file too big to pass the gateway without reading it', async () => {
    const huge = {
      size: 24 * 1024 * 1024 + 1,
      type: 'video/mp4',
      arrayBuffer: () => Promise.reject(new Error('must not read')),
    } as Blob;
    expect(await readAttachment(huge)).toEqual({ ok: false, reason: 'tooLarge' });
  });

  it('encodes a file larger than one chunk without losing a byte', async () => {
    const bytes = new Uint8Array(0x8000 * 2 + 5).map((_, index) => index % 251);
    const read = await readAttachment(new Blob([bytes], { type: 'application/pdf' }));
    expect(read.ok).toBe(true);
    if (read.ok) expect(Uint8Array.from(Buffer.from(read.bodyBase64, 'base64'))).toEqual(bytes);
  });
});
