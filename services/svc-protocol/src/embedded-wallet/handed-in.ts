import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { HANDED_IN_TOLD } from '@intafaced/contracts/protocol-embedded-wallet-send';
import type { Sql } from 'postgres';
import { isAddress, isHex, keccak256, parseTransaction, stringToHex, type Address, type Hex, type TransactionSerialized } from 'viem';
import { z } from 'zod';

/** What our service handed to the node for a made wallet. Only it hands anything in, so what isn't here never left. */
export interface HandedIn {
  readonly chainId: number;
  readonly hash: Hex;
  readonly nonce: number;
  /** Tells whether another one does the same: a hash of network, recipient, value and data. */
  readonly call: Hex;
  readonly to: Address;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly at: Date;
}
export interface HandedInStore {
  /** Written before the node gets it. False: it was there already, and its time stays the first one. */
  note(userId: string, one: HandedIn): Promise<boolean>;
  /** It surely never went. */
  forget(userId: string, chainId: number, hash: Hex): Promise<void>;
  /** This person's last ones on a network, newest first. */
  last(userId: string, chainId: number): Promise<readonly HandedIn[]>;
}
const KEPT_MS = 30 * 24 * 3_600_000;
/** So many stay however old they are. A page takes a list shorter than `HANDED_IN_TOLD` for all there ever was, and one of them may still be forgotten. */
const ALWAYS_KEPT = 2 * HANDED_IN_TOLD;

export function handedInOf(signed: TransactionSerialized & Hex, chainId: number, at: Date): HandedIn {
  const tx = parseTransaction(signed);
  const { to } = tx;
  if (!to) throw new Error('A transaction that goes to nobody is never handed in.');
  return {
    chainId,
    hash: keccak256(signed),
    nonce: tx.nonce ?? 0,
    call: keccak256(stringToHex(callWords({ chainId, to, value: tx.value ?? 0n, data: tx.data ?? '0x' }))),
    to,
    maxFeePerGas: tx.maxFeePerGas ?? 0n,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas ?? 0n,
    at,
  };
}

export class MemoryHandedInStore implements HandedInStore {
  readonly rows: { userId: string; one: HandedIn }[] = [];
  private of(userId: string, chainId: number) {
    return this.rows.filter((row) => row.userId === userId && row.one.chainId === chainId);
  }
  async note(userId: string, one: HandedIn) {
    if (this.of(userId, one.chainId).some((row) => row.one.hash === one.hash)) return false;
    this.rows.unshift({ userId, one });
    return true;
  }
  async forget(userId: string, chainId: number, hash: Hex) {
    const at = this.rows.findIndex((row) => row.userId === userId && row.one.chainId === chainId && row.one.hash === hash);
    if (at >= 0) this.rows.splice(at, 1);
  }
  async last(userId: string, chainId: number) {
    return this.of(userId, chainId)
      .slice(0, HANDED_IN_TOLD)
      .map((row) => row.one);
  }
}

const word = z.custom<Hex>((value) => isHex(value));
const Row = z.object({
  hash: word,
  nonce: z.coerce.number().int(),
  call: word,
  recipient: z.custom<Address>((value) => typeof value === 'string' && isAddress(value, { strict: false })),
  max_fee_per_gas: z.string(),
  max_priority_fee_per_gas: z.string(),
  handed_in_at: z.coerce.date(),
});

export class PostgresHandedInStore implements HandedInStore {
  constructor(private readonly sql: Sql) {}

  async note(userId: string, one: HandedIn) {
    await this.sql`
      DELETE FROM protocol.handed_in_transactions
      WHERE user_id = ${userId} AND chain_id = ${one.chainId} AND handed_in_at < ${new Date(one.at.getTime() - KEPT_MS).toISOString()}
        AND hash NOT IN (
          SELECT hash FROM protocol.handed_in_transactions
          WHERE user_id = ${userId} AND chain_id = ${one.chainId}
          ORDER BY handed_in_at DESC, nonce DESC
          LIMIT ${ALWAYS_KEPT})`;
    const rows = await this.sql`
      INSERT INTO protocol.handed_in_transactions
        (user_id, chain_id, hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, handed_in_at)
      VALUES (${userId}, ${one.chainId}, ${one.hash}, ${one.nonce}, ${one.call}, ${one.to}, ${one.maxFeePerGas.toString()},
              ${one.maxPriorityFeePerGas.toString()}, ${one.at.toISOString()})
      ON CONFLICT (user_id, chain_id, hash) DO NOTHING
      RETURNING hash`;
    return rows.length > 0;
  }

  async forget(userId: string, chainId: number, hash: Hex) {
    const { sql } = this;
    await sql`DELETE FROM protocol.handed_in_transactions WHERE user_id = ${userId} AND chain_id = ${chainId} AND hash = ${hash}`;
  }

  async last(userId: string, chainId: number): Promise<HandedIn[]> {
    const rows = Row.array().parse(
      await this.sql`
        SELECT hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, handed_in_at
        FROM protocol.handed_in_transactions
        WHERE user_id = ${userId} AND chain_id = ${chainId}
        ORDER BY handed_in_at DESC, nonce DESC
        LIMIT ${HANDED_IN_TOLD}`,
    );
    return rows.map((row) => ({
      chainId,
      hash: row.hash,
      nonce: row.nonce,
      call: row.call,
      to: row.recipient,
      maxFeePerGas: BigInt(row.max_fee_per_gas),
      maxPriorityFeePerGas: BigInt(row.max_priority_fee_per_gas),
      at: row.handed_in_at,
    }));
  }
}
