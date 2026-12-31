/**
 * Every press that sends something from a made wallet, as one row: open, handed in, or closed, which is no row. Only our service hands anything in, and only
 * for an open one, so of handing in and closing exactly one wins. Of each number at most one is open, and whoever presses later closes the one before.
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Sql, TransactionSql } from 'postgres';
import { isAddress, isHex, keccak256, parseTransaction, stringToHex, type Address, type Hex, type TransactionSerialized } from 'viem';
import { z } from 'zod';

/** Whose number it is. The wallet is one of whoever asks: the store doesn't look. */
interface Of {
  readonly wallet: Address;
  readonly chainId: number;
}
export interface Press extends Of {
  readonly id: string;
  readonly nonce: number;
  /** Tells whether another one does the same: a hash of network, recipient, value and data. */
  readonly call: string;
}
/** `call` null: everything with that number. */
export type Closing = Omit<Press, 'call'> & { readonly call: string | null };
export interface HandedIn {
  readonly hash: Hex;
  readonly nonce: number;
  readonly call: Hex;
  readonly to: Address;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly at: Date;
}

/** Each is one step for a wallet, and no two of them run at once. */
export interface SendStore {
  open(press: Press, at: Date): Promise<void>;
  /** Written before the node gets it. The very same one may go in again, whoever pressed. */
  handIn(of: Of, id: string, one: HandedIn): Promise<'handed in' | 'closed'>;
  /** The node surely doesn't have it. Unless it went in more than once: then nobody can say that of the other try. */
  neverWent(of: Of, hash: Hex): Promise<void>;
  close(closing: Closing): Promise<{ isOut: boolean }>;
  /** Everything ever handed in from that number on, newest first. */
  handedIn(of: Of, from: number): Promise<readonly HandedIn[]>;
}
/** So long after a press it may still go in. */
export const OPEN_MS = 10 * 60_000;

export function handedInOf(signed: TransactionSerialized & Hex, chainId: number, at: Date): HandedIn {
  const tx = parseTransaction(signed);
  const { to } = tx;
  if (!to) throw new Error('A transaction that goes to nobody is never handed in.');
  return {
    hash: keccak256(signed),
    nonce: tx.nonce ?? 0,
    call: keccak256(stringToHex(callWords({ chainId, to, value: tx.value ?? 0n, data: tx.data ?? '0x' }))),
    to,
    maxFeePerGas: tx.maxFeePerGas ?? 0n,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas ?? 0n,
    at,
  };
}

export class MemorySendStore implements SendStore {
  private rows: (Press & { readonly openedAt: number; one: HandedIn | null; tries: number })[] = [];
  private of({ wallet, chainId }: Of) {
    return this.rows.filter((row) => row.wallet.toLowerCase() === wallet.toLowerCase() && row.chainId === chainId);
  }
  private drop(gone: readonly unknown[]) {
    this.rows = this.rows.filter((row) => !gone.includes(row));
  }
  async open(press: Press, at: Date) {
    if (this.rows.some(({ id }) => id === press.id)) return;
    this.drop(this.of(press).filter((row) => !row.one && row.nonce === press.nonce));
    this.rows.push({ ...press, openedAt: at.getTime(), one: null, tries: 0 });
  }
  async handIn(of: Of, id: string, one: HandedIn) {
    const isOpen = (row: Press & { openedAt: number; one: HandedIn | null }) =>
      !row.one && row.id === id && row.nonce === one.nonce && row.call === one.call && row.openedAt > one.at.getTime() - OPEN_MS;
    const row = this.of(of).find((it) => it.one?.hash === one.hash) ?? this.of(of).find(isOpen);
    if (!row) return 'closed';
    row.one ??= one;
    row.tries += 1;
    return 'handed in';
  }
  async neverWent(of: Of, hash: Hex) {
    this.drop(this.of(of).filter((row) => row.one?.hash === hash && row.tries === 1));
  }
  async close(closing: Closing) {
    const its = this.of(closing).filter(({ nonce, call }) => nonce === closing.nonce && (closing.call === null || call === closing.call));
    this.drop(its.filter((row) => !row.one));
    return { isOut: its.some((row) => row.one) };
  }
  async handedIn(of: Of, from: number) {
    const all = this.of(of).flatMap(({ one }) => (one && one.nonce >= from ? [one] : []));
    return all.sort((a, b) => b.at.getTime() - a.at.getTime() || b.nonce - a.nonce);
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

export class PostgresSendStore implements SendStore {
  constructor(private readonly sql: Sql) {}

  private async inTurn(of: Of, work: (sql: TransactionSql) => Promise<void>): Promise<void> {
    await this.sql.begin(async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`protocol.wallet_sends:${of.wallet.toLowerCase()}:${of.chainId}`}))`;
      await work(sql);
    });
  }

  async open({ id, wallet, chainId, nonce, call }: Press, at: Date) {
    await this.inTurn({ wallet, chainId }, async (sql) => {
      const [known] = await sql`SELECT 1 FROM protocol.wallet_sends WHERE id = ${id}`;
      if (known) return;
      // Those nobody can hand in any more go too, whatever their number is.
      await sql`
        DELETE FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND hash IS NULL
          AND (nonce = ${nonce} OR opened_at <= ${new Date(at.getTime() - OPEN_MS).toISOString()})`;
      await sql`
        INSERT INTO protocol.wallet_sends (id, wallet, chain_id, nonce, call, opened_at)
        VALUES (${id}, ${wallet.toLowerCase()}, ${chainId}, ${nonce}, ${call}, ${at.toISOString()})`;
    });
  }

  async handIn({ wallet, chainId }: Of, id: string, one: HandedIn): Promise<'handed in' | 'closed'> {
    let is: 'handed in' | 'closed' = 'closed';
    await this.inTurn({ wallet, chainId }, async (sql) => {
      const again = await sql`
        UPDATE protocol.wallet_sends SET tries = tries + 1
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND hash = ${one.hash}`;
      const { count } = again.count
        ? again
        : await sql`
            UPDATE protocol.wallet_sends
            SET hash = ${one.hash}, recipient = ${one.to}, max_fee_per_gas = ${one.maxFeePerGas.toString()},
              max_priority_fee_per_gas = ${one.maxPriorityFeePerGas.toString()}, handed_in_at = ${one.at.toISOString()}, tries = 1
            WHERE id = ${id} AND wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND nonce = ${one.nonce} AND call = ${one.call}
              AND hash IS NULL AND opened_at > ${new Date(one.at.getTime() - OPEN_MS).toISOString()}`;
      if (count === 1) is = 'handed in';
    });
    return is;
  }

  async neverWent({ wallet, chainId }: Of, hash: Hex) {
    await this.inTurn({ wallet, chainId }, async (sql) => {
      await sql`
        DELETE FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND hash = ${hash} AND tries = 1`;
    });
  }

  async close({ wallet, chainId, nonce, call }: Closing) {
    let isOut = true;
    await this.inTurn({ wallet, chainId }, async (sql) => {
      await sql`
        DELETE FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND nonce = ${nonce} AND (${call}::text IS NULL OR call = ${call})
          AND hash IS NULL`;
      const out = await sql`
        SELECT 1 FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND nonce = ${nonce} AND (${call}::text IS NULL OR call = ${call})
        LIMIT 1`;
      isOut = out.length > 0;
    });
    return { isOut };
  }

  async handedIn({ wallet, chainId }: Of, from: number) {
    const rows = Row.array().parse(
      await this.sql`
        SELECT hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, handed_in_at
        FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND nonce >= ${from} AND hash IS NOT NULL
        ORDER BY handed_in_at DESC, nonce DESC`,
    );
    return rows.map((row) => ({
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
