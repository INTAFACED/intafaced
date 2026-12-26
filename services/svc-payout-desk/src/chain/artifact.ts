import { readFileSync } from 'node:fs';
import type { Hex } from 'viem';

interface Artifact {
  readonly sourceHash: string;
  readonly creationCode: Hex;
  readonly runtimeCode: Hex;
}
const read = (name: string): Artifact => JSON.parse(readFileSync(new URL(`../../contracts/${name}.json`, import.meta.url), 'utf8'));

/** Written by `scripts/compile.mjs`. */
export const PAYOUT_DESK = read('PayoutDesk');
export const LIST_CHECK = read('ListCheck');
export const BLOCK_HASHES = read('BlockHashes');
export const PAID_CHECK = read('PaidCheck');
export const SENT_CHECK = read('SentCheck');
