import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Packing } from './closed-past.js';

/** What a server keeps of a past, about a sixth of its size. The app's own copy of the reader runs in a browser, which has no `node:zlib`. */
export const packing: Packing = {
  pack: (text) => deflateRawSync(text, { level: 1 }),
  unpack: (packed) => inflateRawSync(packed).toString('utf8'),
};
