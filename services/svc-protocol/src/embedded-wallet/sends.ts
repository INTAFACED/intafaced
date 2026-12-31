/**
 * Every press that sends something from a made wallet, as one row: open, handed in, or closed. Closed stays: nothing opens it again, and nothing goes in for
 * it. Only our service hands anything in, and only for an open one, so of handing in and closing exactly one wins. Of each number at most one is open, and
 * whoever presses later closes the one before. What time it is says the database: two of our services can differ.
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
/** `call` null: what it does couldn't be read. */
export type Closing = Omit<Press, 'call'> & { readonly call: string | null };
export interface Signed {
  readonly hash: Hex;
  readonly nonce: number;
  readonly call: Hex;
  readonly to: Address;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}
export interface HandedIn extends Signed {
  readonly agoMs: number;
}

/** Each is one step for a wallet, and no two of them run at once. */
export interface SendStore {
  /** Writes only for an id that was never seen. `closed`: that press is over, and needs another one. */
  open(press: Press): Promise<'open' | 'closed'>;
  /** Written before the node gets it. The very same one may go in again, whoever pressed. */
  handIn(of: Of, id: string, one: Signed): Promise<'handed in' | 'closed'>;
  /** The node surely doesn't have it, so its press is closed. Unless it went in more than once: then nobody can say that of the other try. */
  neverWent(of: Of, hash: Hex): Promise<void>;
  /**
   * This press, seen before or not, and every open one that does the same. `isOut`: one of them went in before. Where nobody could read what it does, only
   * this one is closed, and `isOut` says whether any of its number went in or still can.
   */
  close(closing: Closing): Promise<{ isOut: boolean }>;
  /** Everything ever handed in from that number on, newest first. */
  handedIn(of: Of, from: number): Promise<readonly HandedIn[]>;
}
/** So long after a press it may still go in. */
export const OPEN_MS = 10 * 60_000;
/** So long one that never went in is kept. No request is under way for a week. */
const KEPT_MS = 7 * 86_400_000;

export function signedOf(signed: TransactionSerialized & Hex, chainId: number): Signed {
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
  };
}

interface Kept extends Closing {
  readonly openedAt: number;
  one: (Signed & { readonly at: number }) | null;
  tries: number;
  isClosed: boolean;
}
export class MemorySendStore implements SendStore {
  private readonly rows: Kept[] = [];
  constructor(private readonly now: () => number = Date.now) {}
  private of({ wallet, chainId }: Of) {
    return this.rows.filter((row) => row.wallet.toLowerCase() === wallet.toLowerCase() && row.chainId === chainId);
  }
  private keep(press: Closing, isClosed: boolean) {
    this.rows.push({ ...press, openedAt: this.now(), one: null, tries: 0, isClosed });
  }
  private shut(rows: readonly Kept[]) {
    for (const row of rows) if (!row.one) row.isClosed = true;
  }
  async open(press: Press) {
    const known = this.of(press).find(({ id }) => id === press.id);
    if (known) return known.isClosed ? 'closed' : 'open';
    this.shut(this.of(press).filter(({ nonce }) => nonce === press.nonce));
    this.keep(press, false);
    return 'open';
  }
  async handIn(of: Of, id: string, one: Signed) {
    const at = this.now();
    const isOpen = (row: Kept) =>
      !row.one && !row.isClosed && row.id === id && row.nonce === one.nonce && row.call === one.call && row.openedAt > at - OPEN_MS;
    const row = this.of(of).find((it) => it.one?.hash === one.hash) ?? this.of(of).find(isOpen);
    if (!row) return 'closed';
    row.one ??= { ...one, at };
    row.tries += 1;
    return 'handed in';
  }
  async neverWent(of: Of, hash: Hex) {
    for (const row of this.of(of))
      if (row.one?.hash === hash && row.tries === 1) Object.assign(row, { one: null, tries: 0, isClosed: true });
  }
  async close(closing: Closing) {
    const { id, call } = closing;
    if (!this.of(closing).some((row) => row.id === id)) this.keep(closing, true);
    const its = this.of(closing).filter((row) => row.id === id || (row.nonce === closing.nonce && (call === null || row.call === call)));
    this.shut(its.filter((row) => row.id === id || call !== null));
    return { isOut: its.some((row) => row.one !== null || (!row.isClosed && row.openedAt > this.now() - OPEN_MS)) };
  }
  async handedIn(of: Of, from: number) {
    const all = this.of(of).flatMap(({ one }) => (one && one.nonce >= from ? [one] : []));
    return all.sort((a, b) => b.at - a.at || b.nonce - a.nonce).map(({ at, ...one }) => ({ ...one, agoMs: Math.max(0, this.now() - at) }));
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
  ago_ms: z.coerce.number().int(),
});

export class PostgresSendStore implements SendStore {
  constructor(private readonly sql: Sql) {}

  /** `clock_timestamp()` in what runs here is after the wait for the turn. `now()` would be before it. */
  private async inTurn<T>(of: Of, work: (sql: TransactionSql, wallet: string) => Promise<T>): Promise<T> {
    const said = await this.sql.begin(async (sql) => {
      const wallet = of.wallet.toLowerCase();
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`protocol.wallet_sends:${wallet}:${of.chainId}`}))`;
      const is = await work(sql, wallet);
      return () => is;
    });
    return said();
  }

  async open({ id, chainId, nonce, call, ...of }: Press) {
    return this.inTurn({ ...of, chainId }, async (sql, wallet): Promise<'open' | 'closed'> => {
      const [known] = await sql<{ is_closed: boolean }[]>`
        SELECT closed_at IS NOT NULL AS is_closed FROM protocol.wallet_sends WHERE wallet = ${wallet} AND chain_id = ${chainId} AND id = ${id}`;
      if (known) return known.is_closed ? 'closed' : 'open';
      await sql`
        DELETE FROM protocol.wallet_sends
        WHERE wallet = ${wallet} AND chain_id = ${chainId} AND hash IS NULL
          AND coalesce(closed_at, opened_at) < clock_timestamp() - ${KEPT_MS} * interval '1 millisecond'`;
      await sql`
        UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()
        WHERE wallet = ${wallet} AND chain_id = ${chainId} AND nonce = ${nonce} AND hash IS NULL AND closed_at IS NULL`;
      await sql`
        INSERT INTO protocol.wallet_sends (id, wallet, chain_id, nonce, call, opened_at)
        VALUES (${id}, ${wallet}, ${chainId}, ${nonce}, ${call}, clock_timestamp())`;
      return 'open';
    });
  }

  async handIn(of: Of, id: string, one: Signed) {
    return this.inTurn(of, async (sql, wallet): Promise<'handed in' | 'closed'> => {
      const again = await sql`
        UPDATE protocol.wallet_sends SET tries = tries + 1
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND hash = ${one.hash}`;
      const { count } = again.count
        ? again
        : await sql`
            UPDATE protocol.wallet_sends
            SET hash = ${one.hash}, recipient = ${one.to}, max_fee_per_gas = ${one.maxFeePerGas.toString()},
              max_priority_fee_per_gas = ${one.maxPriorityFeePerGas.toString()}, handed_in_at = clock_timestamp(), tries = 1
            WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND id = ${id} AND nonce = ${one.nonce} AND call = ${one.call}
              AND hash IS NULL AND closed_at IS NULL AND opened_at > clock_timestamp() - ${OPEN_MS} * interval '1 millisecond'`;
      return count === 1 ? 'handed in' : 'closed';
    });
  }

  async neverWent(of: Of, hash: Hex) {
    await this.inTurn(
      of,
      (sql, wallet) => sql`
        UPDATE protocol.wallet_sends
        SET hash = NULL, recipient = NULL, max_fee_per_gas = NULL, max_priority_fee_per_gas = NULL, handed_in_at = NULL, tries = 0,
          closed_at = clock_timestamp()
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND hash = ${hash} AND tries = 1`,
    );
  }

  async close({ id, nonce, call, ...of }: Closing) {
    return this.inTurn(of, async (sql, wallet) => {
      await sql`
        INSERT INTO protocol.wallet_sends (id, wallet, chain_id, nonce, call, opened_at, closed_at)
        VALUES (${id}, ${wallet}, ${of.chainId}, ${nonce}, ${call}, clock_timestamp(), clock_timestamp())
        ON CONFLICT (wallet, chain_id, id) DO NOTHING`;
      await sql`
        UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND (id = ${id} OR (nonce = ${nonce} AND call = ${call}))
          AND hash IS NULL AND closed_at IS NULL`;
      const out = await sql`
        SELECT 1 FROM protocol.wallet_sends
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND closed_at IS NULL
          AND (hash IS NOT NULL OR opened_at > clock_timestamp() - ${OPEN_MS} * interval '1 millisecond')
          AND (id = ${id} OR (nonce = ${nonce} AND (${call}::text IS NULL OR call = ${call})))
        LIMIT 1`;
      return { isOut: out.length > 0 };
    });
  }

  async handedIn({ wallet, chainId }: Of, from: number) {
    const rows = Row.array().parse(
      await this.sql`
        SELECT hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas,
          greatest(0, floor(extract(epoch FROM clock_timestamp() - handed_in_at) * 1000))::bigint AS ago_ms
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
      agoMs: row.ago_ms,
    }));
  }
}
