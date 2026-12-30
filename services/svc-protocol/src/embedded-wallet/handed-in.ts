import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { HANDED_IN_TOLD } from '@intafaced/contracts/protocol-embedded-wallet-send';
import type { Sql, TransactionSql } from 'postgres';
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
/** `call` null: everything with that number. */
export interface Closing {
  readonly chainId: number;
  readonly nonce: number;
  readonly call: string | null;
}
export interface HandedInStore {
  /**
   * Written before the node gets it. `again`: it was there already, and its time stays the first one. `closed`: somebody was told that it isn't sent, after
   * the press it comes from had heard `closed`, so it isn't written and doesn't go.
   */
  note(userId: string, one: HandedIn, closed: number): Promise<'first' | 'again' | 'closed'>;
  /** How far this person's closing has got. */
  closed(userId: string): Promise<number>;
  /** When this one isn't there, no earlier press for it goes in any more. In one step with `note`, so one of the two is first. */
  close(userId: string, one: Closing, at: Date): Promise<void>;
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

const covers = ({ nonce, call }: Closing, one: Pick<HandedIn, 'nonce' | 'call'>): boolean =>
  nonce === one.nonce && (call === null || call === one.call);

export class MemoryHandedInStore implements HandedInStore {
  readonly rows: { userId: string; one: HandedIn }[] = [];
  private readonly closings: (Closing & { userId: string; id: number })[] = [];
  private of(userId: string, chainId: number) {
    return this.rows.filter((row) => row.userId === userId && row.one.chainId === chainId);
  }
  async note(userId: string, one: HandedIn, closed: number) {
    if (this.of(userId, one.chainId).some((row) => row.one.hash === one.hash)) return 'again';
    const isClosed = this.closings.some((it) => it.userId === userId && it.id > closed && it.chainId === one.chainId && covers(it, one));
    if (isClosed) return 'closed';
    this.rows.unshift({ userId, one });
    return 'first';
  }
  async closed(userId: string) {
    return Math.max(0, ...this.closings.filter((it) => it.userId === userId).map(({ id }) => id));
  }
  async close(userId: string, one: Closing) {
    if (this.of(userId, one.chainId).some((row) => covers(one, row.one))) return;
    this.closings.push({ ...one, userId, id: this.closings.length + 1 });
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

  /** One after another for a person, so whatever is closed and whatever is written each see the other. */
  private async inTurn(userId: string, work: (tx: TransactionSql) => Promise<void>): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.handed_in_transactions:${userId}`}))`;
      await work(tx);
    });
  }

  async note(userId: string, one: HandedIn, closed: number) {
    let noted: 'first' | 'again' | 'closed' = 'closed';
    await this.inTurn(userId, async (tx) => {
      noted = await this.write(tx, { userId, closed }, one);
    });
    return noted;
  }

  async closed(userId: string) {
    const [row] = await this.sql`SELECT coalesce(max(id), 0) AS id FROM protocol.closed_sends WHERE user_id = ${userId}`;
    return Number(row?.['id'] ?? 0);
  }

  async close(userId: string, { chainId, nonce, call }: Closing, at: Date) {
    await this.inTurn(userId, async (tx) => {
      const there = await tx`
        SELECT 1 FROM protocol.handed_in_transactions
        WHERE user_id = ${userId} AND chain_id = ${chainId} AND nonce = ${nonce} AND (${call}::text IS NULL OR call = ${call})
        LIMIT 1`;
      if (there.length > 0) return;
      await tx`
        DELETE FROM protocol.closed_sends
        WHERE user_id = ${userId} AND closed_at < ${new Date(at.getTime() - KEPT_MS).toISOString()}`;
      await tx`DELETE FROM protocol.closed_sends WHERE user_id = ${userId} AND chain_id = ${chainId} AND nonce = ${nonce} AND call = ${call ?? ''}`;
      await tx`
        INSERT INTO protocol.closed_sends (user_id, chain_id, nonce, call, closed_at)
        VALUES (${userId}, ${chainId}, ${nonce}, ${call ?? ''}, ${at.toISOString()})`;
    });
  }

  private async write(
    sql: TransactionSql,
    { userId, closed }: { readonly userId: string; readonly closed: number },
    one: HandedIn,
  ): Promise<'first' | 'again' | 'closed'> {
    const [known] = await sql`
      SELECT 1 FROM protocol.handed_in_transactions WHERE user_id = ${userId} AND chain_id = ${one.chainId} AND hash = ${one.hash}`;
    if (known) return 'again';
    const [over] = await sql`
      SELECT 1 FROM protocol.closed_sends
      WHERE user_id = ${userId} AND chain_id = ${one.chainId} AND nonce = ${one.nonce} AND call IN (${one.call}, '') AND id > ${closed}
      LIMIT 1`;
    if (over) return 'closed';
    await sql`
      DELETE FROM protocol.handed_in_transactions
      WHERE user_id = ${userId} AND chain_id = ${one.chainId} AND handed_in_at < ${new Date(one.at.getTime() - KEPT_MS).toISOString()}
        AND hash NOT IN (
          SELECT hash FROM protocol.handed_in_transactions
          WHERE user_id = ${userId} AND chain_id = ${one.chainId}
          ORDER BY handed_in_at DESC, nonce DESC
          LIMIT ${ALWAYS_KEPT})`;
    await sql`
      INSERT INTO protocol.handed_in_transactions
        (user_id, chain_id, hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, handed_in_at)
      VALUES (${userId}, ${one.chainId}, ${one.hash}, ${one.nonce}, ${one.call}, ${one.to}, ${one.maxFeePerGas.toString()},
              ${one.maxPriorityFeePerGas.toString()}, ${one.at.toISOString()})`;
    return 'first';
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
