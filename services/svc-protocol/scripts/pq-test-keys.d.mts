import type { KeyObject } from 'node:crypto';
import type { Hex } from 'viem';

/** A test key for the post-quantum account. Never a real key. */
export interface PqTestKey {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
  readonly native: KeyObject | null;
}

/** The key made from one repeated byte. */
export function pqTestKey(seedByte: number): PqTestKey;
/** A real SLH-DSA-SHA2-128s signature. */
export function pqSign(digest: string, key: PqTestKey): Promise<Hex>;
