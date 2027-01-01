/**
 * Every press that sends something from a made wallet, as one row: open, handed in, or closed. Closed stays: nothing opens it again, and nothing goes in for
 * it. Only our service hands anything in, and only for an open one, so of handing in and closing exactly one wins. Of each number at most one is open, and
 * whoever presses later closes the one before. What time it is says the database: two of our services can differ.
 *
 * Whatever was handed in and isn't final counts, at every number and from every device: the same thing never goes out under a second number while the network
 * can still take the first. A stop and a sign of life for protected money ask nobody. They need no open press, and nothing pushes them out.
 *
 * What went in is kept as it was signed for a day, so one that the network lost can go in again. It is the very same one, so it can't go through twice.
 * Whoever sent it was told until then that it is still on its way. So for a few minutes the same thing isn't taken under another number, also when it has just
 * gone through: that press is still meant for the first one.
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Sql, TransactionSql } from 'postgres';
import { isAddress, isHex, keccak256, parseTransaction, stringToHex, type Address, type Hex, type TransactionSerialized } from 'viem';
import { z } from 'zod';
import { numbersOver } from '../numbers-over.js';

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
  /** A stop or a sign of life for protected money. Read in the transaction itself: nobody has to say so. */
  readonly urgent: boolean;
}
export interface HandedIn extends Signed {
  readonly agoMs: number;
  /** So long ago our service put it in again by itself. Null: it never did. */
  readonly againMs: number | null;
}
/** As it was signed. Only our node gets it: no answer to a page has it, and no log. */
export type Whole = Signed & { readonly raw: Hex };
/** `twin`: the same thing can still go in under another number, or has just gone in again. `gave way`: something urgent has its number. In both cases nothing is written. */
export type Verdict = 'handed in' | 'closed' | 'twin' | 'gave way';
/** Whether that number is over: what went in with it is in a block, or never can be any more. */
export type Over = (nonce: number) => boolean;

/** Each is one step for a wallet, and no two of them run at once. */
export interface SendStore {
  /** Writes only for an id that was never seen. `closed`: that press is over, and needs another one. */
  open(press: Press): Promise<'open' | 'closed'>;
  /**
   * What `handIn` would say now, asked before anything counts the payment. From a yes on the same thing under another number hears `twin` for a moment, so of
   * two that come at once only one is counted.
   */
  claim(press: Of & Pick<Press, 'id'>, one: Whole, over: Over): Promise<Verdict>;
  /** Written before the node gets it. The very same one may go in again, whoever pressed, and then that press is over: it was meant for this one. */
  handIn(press: Of & Pick<Press, 'id'>, one: Whole, over: Over): Promise<Verdict>;
  /** The node surely doesn't have it, so its press is closed. Unless it went in more than once: then nobody can say that of the other try. */
  neverWent(of: Of, hash: Hex): Promise<void>;
  /**
   * This press, seen before or not, and every open one that does the same. `isOut`: one of them went in before. Where nobody could read what it does, only
   * this one is closed, and `isOut` says whether any of its number went in or still can.
   */
  close(closing: Closing): Promise<{ isOut: boolean }>;
  /** Everything ever handed in from that number on, newest first. */
  handedIn(of: Of, from: number): Promise<readonly HandedIn[]>;
  /** The newest of each number from there on, the lowest first: the only ones that may go in again. Those of the last day, and none whose number is pressed. */
  kept(of: Of, from: number): Promise<readonly (HandedIn & Whole)[]>;
  /** Written before the node gets it again. False: something came after it meanwhile, so it stays where it is. */
  again(of: Of, hash: Hex): Promise<boolean>;
}
/** So long after it was handed in, one can go in again by itself. */
export const AGAIN_MS = 86_400_000;
/** So long after a press it may still go in. */
export const OPEN_MS = 10 * 60_000;
/** So long nothing else takes the number of a stop. The pages wait as long for one without an answer. */
const URGENT_MS = 5 * 60_000;
/** So long the same thing under another number waits for one that is being counted. That asks others, and each of them answers within seconds. */
export const CLAIM_MS = 30_000;
/** So long after our service put one in again, the same thing under another number waits, wherever the first one is by then. The page says how long. */
export const JUST_AGAIN_MS = 5 * 60_000;

/** `all`: every one of this wallet with this number, and every one that does the same, the newest first. Null: nothing speaks against it. */
export function judge(all: readonly HandedIn[], one: Signed, over: Over): 'twin' | 'gave way' | null {
  if (one.urgent) return null;
  const at = all.findIndex(({ hash }) => hash === one.hash);
  const since = at < 0 ? all.filter(({ agoMs }) => agoMs < URGENT_MS) : all.slice(0, at);
  if (since.some(({ urgent, nonce }) => urgent && nonce === one.nonce)) return 'gave way';
  // The very same one was judged when it came the first time.
  if (at >= 0) return null;
  const isAsked = ({ nonce, againMs }: HandedIn): boolean => !over(nonce) || (againMs !== null && againMs < JUST_AGAIN_MS);
  return all.some((it) => it.call === one.call && it.nonce !== one.nonce && isAsked(it)) ? 'twin' : null;
}
type Ask = (method: string, params: unknown[]) => Promise<unknown>;
export const whatIsOver = ({ ask, sends }: { ask: Ask; sends: SendStore }, of: Of, one: Signed): Promise<Over> =>
  numbersOver(ask, of.wallet, async (from) =>
    (await sends.handedIn(of, from)).filter(({ call, nonce }) => call === one.call && nonce !== one.nonce),
  );

/** So long one that never went in is kept. No request is under way for a week. */
const KEPT_MS = 7 * 86_400_000;

/** `urgent`: a stop or a sign of life for protected money, or what its main key needs for one. */
export function signedOf(signed: TransactionSerialized & Hex, chainId: number, urgent = false): Whole {
  const tx = parseTransaction(signed);
  const { to } = tx;
  if (!to) throw new Error('A transaction that goes to nobody is never handed in.');
  const what = { to, value: tx.value ?? 0n, data: tx.data ?? '0x' };
  return {
    hash: keccak256(signed),
    nonce: tx.nonce ?? 0,
    call: keccak256(stringToHex(callWords({ chainId, ...what }))),
    to,
    maxFeePerGas: tx.maxFeePerGas ?? 0n,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas ?? 0n,
    urgent,
    raw: signed,
  };
}

interface Kept extends Closing {
  readonly openedAt: number;
  claimedAt?: number;
  one: (Whole & { readonly at: number; againAt?: number }) | null;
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
  private rowOf({ id, ...of }: Of & Pick<Press, 'id'>, one: Whole) {
    const isOpen = (row: Kept) =>
      !row.one && !row.isClosed && row.id === id && row.nonce === one.nonce && row.call === one.call && row.openedAt > this.now() - OPEN_MS;
    return this.of(of).find((it) => it.one?.hash === one.hash) ?? this.of(of).find(isOpen);
  }
  async claim(press: Of & Pick<Press, 'id'>, one: Whole, over: Over): Promise<Verdict> {
    const against = judge(await this.handedIn(press, 0), one, over);
    if (against || one.urgent) return against ?? 'handed in';
    const row = this.rowOf(press, one);
    if (!row) return 'closed';
    if (row.one) return 'handed in';
    const isCounted = (it: Kept) => !it.one && !it.isClosed && (it.claimedAt ?? -Infinity) > this.now() - CLAIM_MS;
    if (this.of(press).some((it) => it.call === one.call && it.nonce !== one.nonce && isCounted(it) && !over(it.nonce))) return 'twin';
    row.claimedAt = this.now();
    return 'handed in';
  }
  async handIn({ id, ...of }: Of & Pick<Press, 'id'>, one: Whole, over: Over): Promise<Verdict> {
    const at = this.now();
    const against = judge(await this.handedIn(of, 0), one, over);
    if (against) return against;
    if (one.urgent && !this.of(of).some((row) => row.id === id || row.one?.hash === one.hash)) {
      this.shut(this.of(of).filter(({ nonce }) => nonce === one.nonce));
      this.keep({ ...of, id, nonce: one.nonce, call: one.call }, false);
    }
    const row = this.rowOf({ id, ...of }, one);
    if (!row) return 'closed';
    this.shut(this.of(of).filter((it) => it.id === id && it !== row));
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
    return all
      .sort((a, b) => b.at - a.at || b.nonce - a.nonce)
      .map((one) => ({
        hash: one.hash,
        nonce: one.nonce,
        call: one.call,
        to: one.to,
        maxFeePerGas: one.maxFeePerGas,
        maxPriorityFeePerGas: one.maxPriorityFeePerGas,
        urgent: one.urgent,
        agoMs: Math.max(0, this.now() - one.at),
        againMs: one.againAt === undefined ? null : Math.max(0, this.now() - one.againAt),
      }));
  }
  async kept(of: Of, from: number) {
    const isPressed = (nonce: number) =>
      this.of(of).some((row) => row.nonce === nonce && !row.one && !row.isClosed && row.openedAt > this.now() - OPEN_MS);
    const newest = new Map<number, HandedIn>();
    for (const one of await this.handedIn(of, from)) if (!newest.has(one.nonce)) newest.set(one.nonce, one);
    return [...newest.values()]
      .filter(({ nonce, agoMs }) => agoMs < AGAIN_MS && !isPressed(nonce))
      .sort((a, b) => a.nonce - b.nonce)
      .flatMap((one) => {
        const raw = this.of(of).find((row) => row.one?.hash === one.hash)?.one?.raw;
        return raw === undefined ? [] : [{ ...one, raw }];
      });
  }
  async again(of: Of, hash: Hex) {
    const row = this.of(of).find((one) => one.one?.hash === hash);
    if (!row?.one || !(await this.kept(of, 0)).some((one) => one.hash === hash)) return false;
    row.tries += 1;
    row.one.againAt = this.now();
    return true;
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
  urgent: z.boolean(),
  ago_ms: z.coerce.number().int(),
  again_ms: z.coerce.number().int().nullable(),
});
const handedInOf = (row: z.infer<typeof Row>): HandedIn => ({
  hash: row.hash,
  nonce: row.nonce,
  call: row.call,
  to: row.recipient,
  maxFeePerGas: BigInt(row.max_fee_per_gas),
  maxPriorityFeePerGas: BigInt(row.max_priority_fee_per_gas),
  urgent: row.urgent,
  agoMs: row.ago_ms,
  againMs: row.again_ms,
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
        UPDATE protocol.wallet_sends SET raw = NULL
        WHERE wallet = ${wallet} AND chain_id = ${chainId} AND raw IS NOT NULL
          AND handed_in_at < clock_timestamp() - ${AGAIN_MS} * interval '1 millisecond'`;
      await this.begin(sql, wallet, { id, chainId, nonce, call });
      return 'open';
    });
  }

  /** Every other open one of its number is closed. */
  private async begin(sql: TransactionSql, wallet: string, { id, chainId, nonce, call }: Omit<Press, 'wallet'>): Promise<void> {
    await sql`
      UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()
      WHERE wallet = ${wallet} AND chain_id = ${chainId} AND nonce = ${nonce} AND hash IS NULL AND closed_at IS NULL`;
    await sql`
      INSERT INTO protocol.wallet_sends (id, wallet, chain_id, nonce, call, opened_at)
      VALUES (${id}, ${wallet}, ${chainId}, ${nonce}, ${call}, clock_timestamp())`;
  }

  /** The press that this one may go in for. */
  private isOpenFor(by: Sql | TransactionSql, id: string, one: Whole) {
    return by`id = ${id} AND nonce = ${one.nonce} AND call = ${one.call}
      AND hash IS NULL AND closed_at IS NULL AND opened_at > clock_timestamp() - ${OPEN_MS} * interval '1 millisecond'`;
  }
  async claim({ id, ...of }: Of & Pick<Press, 'id'>, one: Whole, over: Over) {
    return this.inTurn(of, async (sql, wallet): Promise<Verdict> => {
      const against = judge(await this.read(sql, of, sql`nonce = ${one.nonce} OR call = ${one.call}`), one, over);
      if (against || one.urgent) return against ?? 'handed in';
      const [row] = await sql<{ is_in: boolean }[]>`
        SELECT hash IS NOT NULL AS is_in FROM protocol.wallet_sends
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND (hash = ${one.hash} OR (${this.isOpenFor(sql, id, one)}))
        ORDER BY is_in DESC LIMIT 1`;
      if (!row) return 'closed';
      if (row.is_in) return 'handed in';
      const counted = await sql<{ nonce: string }[]>`
        SELECT nonce::text FROM protocol.wallet_sends
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND call = ${one.call} AND nonce <> ${one.nonce} AND hash IS NULL AND closed_at IS NULL
          AND claimed_at > clock_timestamp() - ${CLAIM_MS} * interval '1 millisecond'`;
      if (counted.some(({ nonce }) => !over(Number(nonce)))) return 'twin';
      await sql`
        UPDATE protocol.wallet_sends SET claimed_at = clock_timestamp()
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND id = ${id}`;
      return 'handed in';
    });
  }

  async handIn({ id, ...of }: Of & Pick<Press, 'id'>, one: Whole, over: Over) {
    return this.inTurn(of, async (sql, wallet): Promise<Verdict> => {
      const against = judge(await this.read(sql, of, sql`nonce = ${one.nonce} OR call = ${one.call}`), one, over);
      if (against) return against;
      if (one.urgent) {
        const known = await sql`
          SELECT 1 FROM protocol.wallet_sends
          WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND (id = ${id} OR hash = ${one.hash})`;
        if (known.length === 0) await this.begin(sql, wallet, { id, chainId: of.chainId, nonce: one.nonce, call: one.call });
      }
      const again = await sql`
        UPDATE protocol.wallet_sends SET tries = tries + 1
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND hash = ${one.hash}`;
      if (again.count)
        await sql`
          UPDATE protocol.wallet_sends SET closed_at = clock_timestamp()
          WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND id = ${id} AND hash IS NULL AND closed_at IS NULL`;
      const { count } = again.count
        ? again
        : await sql`
            UPDATE protocol.wallet_sends
            SET hash = ${one.hash}, recipient = ${one.to}, max_fee_per_gas = ${one.maxFeePerGas.toString()},
              max_priority_fee_per_gas = ${one.maxPriorityFeePerGas.toString()}, handed_in_at = clock_timestamp(), tries = 1, urgent = ${one.urgent},
              raw = ${one.raw}
            WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND ${this.isOpenFor(sql, id, one)}`;
      return count === 1 ? 'handed in' : 'closed';
    });
  }

  async neverWent(of: Of, hash: Hex) {
    await this.inTurn(
      of,
      (sql, wallet) => sql`
        UPDATE protocol.wallet_sends
        SET hash = NULL, recipient = NULL, max_fee_per_gas = NULL, max_priority_fee_per_gas = NULL, handed_in_at = NULL, again_at = NULL, tries = 0,
          urgent = false, raw = NULL, closed_at = clock_timestamp()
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

  async handedIn(of: Of, from: number) {
    return this.read(this.sql, of, this.sql`nonce >= ${from}`);
  }

  /** Nothing went in for that number after it, and nobody is at a press for it right now. */
  private isLast(by: Sql | TransactionSql) {
    return by`one.raw IS NOT NULL AND one.handed_in_at > clock_timestamp() - ${AGAIN_MS} * interval '1 millisecond' AND NOT EXISTS (
      SELECT 1 FROM protocol.wallet_sends other
      WHERE other.wallet = one.wallet AND other.chain_id = one.chain_id AND other.nonce = one.nonce AND other.id <> one.id
        AND (other.handed_in_at > one.handed_in_at
          OR (other.hash IS NULL AND other.closed_at IS NULL AND other.opened_at > clock_timestamp() - ${OPEN_MS} * interval '1 millisecond')))`;
  }

  async kept({ wallet, chainId }: Of, from: number) {
    const rows = await this.sql`
      SELECT hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, urgent, raw,
        greatest(0, floor(extract(epoch FROM clock_timestamp() - handed_in_at) * 1000))::bigint AS ago_ms,
        CASE WHEN again_at IS NOT NULL THEN greatest(0, floor(extract(epoch FROM clock_timestamp() - again_at) * 1000))::bigint END AS again_ms
      FROM protocol.wallet_sends one
      WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND nonce >= ${from} AND ${this.isLast(this.sql)}
      ORDER BY nonce`;
    return Row.extend({ raw: word })
      .array()
      .parse(rows)
      .map((row) => ({ ...handedInOf(row), raw: row.raw }));
  }

  async again(of: Of, hash: Hex) {
    return this.inTurn(of, async (sql, wallet) => {
      const { count } = await sql`
        UPDATE protocol.wallet_sends one SET tries = tries + 1, again_at = clock_timestamp()
        WHERE wallet = ${wallet} AND chain_id = ${of.chainId} AND hash = ${hash} AND ${this.isLast(sql)}`;
      return count === 1;
    });
  }

  private async read(by: Sql | TransactionSql, { wallet, chainId }: Of, those: ReturnType<Sql>): Promise<HandedIn[]> {
    const rows = Row.array().parse(
      await by`
        SELECT hash, nonce, call, recipient, max_fee_per_gas, max_priority_fee_per_gas, urgent,
          greatest(0, floor(extract(epoch FROM clock_timestamp() - handed_in_at) * 1000))::bigint AS ago_ms,
          CASE WHEN again_at IS NOT NULL THEN greatest(0, floor(extract(epoch FROM clock_timestamp() - again_at) * 1000))::bigint END AS again_ms
        FROM protocol.wallet_sends
        WHERE wallet = ${wallet.toLowerCase()} AND chain_id = ${chainId} AND hash IS NOT NULL AND (${those})
        ORDER BY handed_in_at DESC, nonce DESC`,
    );
    return rows.map(handedInOf);
  }
}
