/** The readers of the venue's public answers, and nothing else. Nothing here may load a module that signs. */
import { inflateRawSync } from 'node:zlib';
import { l2Message as read, type L2Message } from './l2-book.js';
import type { Json } from './wire-json.js';

export { amt, arr, int, messageOf, obj, str, type Json } from './wire-json.js';
export { l2Changed, type L2Book, type L2Message } from './l2-book.js';
export { leverageTiersOf, marginTablesOf, type LeverageTier, type MarginTables } from './margin-tables.js';

const LONGEST_CHANGE = 1 << 20;

/** The app's own copy of the desk's reader runs in a browser, which has no `node:zlib`: only this door unpacks by itself. */
export const l2Message = (data: Json): L2Message =>
  read(data, (base64) => inflateRawSync(Buffer.from(base64, 'base64'), { maxOutputLength: LONGEST_CHANGE }).toString('utf8'));
