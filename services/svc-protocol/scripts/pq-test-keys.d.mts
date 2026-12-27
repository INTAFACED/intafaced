import type { KeyObject } from 'node:crypto';
import type { Hex } from 'viem';

/** A test key for the post-quantum account. Never a real key. */
export interface PqTestKey {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
  readonly native: KeyObject | null;
}

/** Room for any send that checks a signature; those take under 3.5 million. */
export const PQ_SEND_GAS: bigint;
/** The key made from one repeated byte. */
export function pqTestKey(seedByte: number): PqTestKey;
/** A real SLH-DSA-SHA2-128s signature. */
export function pqSign(digest: string, key: PqTestKey): Promise<Hex>;
