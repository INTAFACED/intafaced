import { inflateRawSync } from 'node:zlib';

const MAX_CHANGE_BYTES = 1 << 20;

/** External: a book change can come packed, as base64 of raw DEFLATE (the exchange's `l2` stream). */
export const unpack = (base64: string): string =>
  inflateRawSync(Buffer.from(base64, 'base64'), { maxOutputLength: MAX_CHANGE_BYTES }).toString('utf8');
