import { z } from 'zod';
import type { Event } from '../domain/events.js';
import { VenueError } from '../errors.js';
import { canonical } from '../domain/events.js';
import {
  isBridged,
  type BridgeMove,
  type Signed,
  type SignedMove,
  type SignedOrder,
  type Staked,
  type Statement,
  type TwapOrder,
  type Want,
} from '../domain/evidence.js';
import { formatAmount, parseAmount, type Amount } from '../money.js';
import { jsonOf, objectOf, type Sql } from '../store/db.js';
import { weightOf, type Beside, type Reader } from './client.js';
import type { Markets } from './markets.js';
import { readCandles, readLedger, readOrders, readRates, readStakes } from './rows.js';
import { ticks } from '../clock.js';
import { sure } from '@intafaced/feature-kit';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface BridgeProof {
  readonly t: number;
  readonly moves: readonly BridgeMove[];
}

const BRIDGE = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** FinalizedWithdrawal(address indexed user, address destination, uint64 usd, uint64 nonce, bytes32 message) */
const WITHDRAWN = '0xe5c7fe3a4ffca1590f26d74c8ba8b0db69557f7f4607a2a43f82e93041611978';
const USDC = new Set(['0xaf88d065e77c8cc2239327c5edb3a432268e5831', '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8']);
const receipt = z.object({
  result: z
    .object({
      blockNumber: z.string(),
      status: z.string(),
      logs: z.array(z.object({ address: z.string(), topics: z.array(z.string()), data: z.string() })),
    })
    .nullable(),
});
const block = z.object({ result: z.object({ timestamp: z.string() }) });
const decimal = (micro: bigint): string => `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;

type StoredMove = Omit<BridgeMove, 'amount'> & { readonly amount: string };
const stored = z.array(z.object({ out: z.boolean(), who: z.string(), amount: z.string(), nonce: z.string().nullable() }));
const storedRates = z.array(z.tuple([z.number(), z.string()]));
/** By day: the lowest, the highest and the last price, or null when nobody traded on it. */
const storedPrices = z.array(z.tuple([z.number().int(), z.tuple([z.string(), z.string(), z.string()]).nullable()]));
/** What a transaction moved to the bridge or from it. Everybody's, with whose it is: one transaction there can pay out to many. Kept is only what is this address's own. */
export function bridgeMoves(
  logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[],
): StoredMove[] {
  const bridge = `0x${BRIDGE.slice(2).padStart(64, '0')}`;
  return logs.flatMap((log): StoredMove[] => {
    const [topic, first = '', second] = log.topics.map((t) => t.toLowerCase());
    const from = log.address.toLowerCase();
    const who = `0x${first.slice(26)}`;
    const word = (n: number): bigint => BigInt(`0x${log.data.slice(2 + n * 64, 66 + n * 64)}`);
    if (USDC.has(from) && topic === TRANSFER && second === bridge) return [{ out: false, who, amount: decimal(word(0)), nonce: null }];
    if (from === BRIDGE && topic === WITHDRAWN) return [{ out: true, who, amount: decimal(word(1)), nonce: word(2).toString() }];
    return [];
  });
}

/**
 * A deposit or withdrawal over the bridge has the hash of a transaction on Arbitrum. That is another chain, so it bears out both the
 * amount and the time. What we found is kept: it cannot change.
 */
export async function lookUpBridge(
  db: Sql,
  { venue, address, events, warn }: { venue: Beside; address: string; events: readonly Event[]; warn: (message: string) => void },
): Promise<Map<string, BridgeProof>> {
  const hashes = [...new Set(events.flatMap((e) => (e.kind === 'transfer' && isBridged(e) ? [e.hash] : [])))];
  const read = async () => {
    const rows = await db`SELECT hash, time_ms, moves FROM bridge_proofs WHERE address = ${address} AND hash = ANY(${hashes})`;
    return new Map(
      rows.map((r) => [
        String(r.hash),
        { t: Number(r.time_ms), moves: stored.parse(r.moves).map((m) => ({ ...m, amount: parseAmount(m.amount) })) },
      ]),
    );
  };
  const known = await read();
  for (const hash of hashes.filter((h) => !known.has(h)))
    try {
      const { result } = receipt.parse(await venue.arbitrum('eth_getTransactionReceipt', [hash]));
      if (result === null || result.status !== '0x1') continue;
      const moves = bridgeMoves(result.logs).filter((m) => m.who === address);
      const { timestamp } = block.parse(await venue.arbitrum('eth_getBlockByNumber', [result.blockNumber, false])).result;
      await db`INSERT INTO bridge_proofs (address, hash, time_ms, moves) VALUES (${address}, ${hash}, ${Number(BigInt(timestamp)) * 1_000}, ${jsonOf(db, moves)})
        ON CONFLICT DO NOTHING`;
    } catch (err) {
      warn(`a deposit or withdrawal was not found on Arbitrum: ${err instanceof Error ? err.message : String(err)}`);
    }
  return read();
}

const signedList = z.object({
  txs: z.array(
    z.object({ time: z.number().int(), hash: z.string(), user: z.string(), error: z.string().nullish(), action: z.unknown().optional() }),
  ),
});
const text = z.string().nullish();
const action = z.looseObject({
  type: z.string(),
  destination: text,
  subAccountUser: text,
  isDeposit: z.boolean().optional(),
  vaultAddress: text,
  amount: text,
  usd: z.number().optional(),
  token: z.unknown().optional(),
  sourceDex: text,
  destinationDex: text,
  fromSubAccount: text,
  time: z.number().int().optional(),
  builder: z.object({ b: z.string(), f: z.number().int() }).nullish(),
  orders: z.array(z.object({ a: z.number().int(), b: z.boolean(), s: z.string() })).optional(),
});
type Action = z.infer<typeof action>;
/** What an action does with money. Null: nothing we have to find in the venue's list. */
function moveOf(tx: { time: number; hash: string; user: string }, a: Action): SignedMove | null {
  const by = tx.user.toLowerCase();
  const exact = (value: string | null | undefined): Amount | null => (/^\d+(\.\d+)?$/.test(value ?? '') ? parseAmount(sure(value)) : null);
  const micro = a.usd !== undefined && Number.isSafeInteger(a.usd) ? BigInt(a.usd) * 10n ** 12n : null;
  const move = (kind: SignedMove['kind'], rest: Partial<SignedMove>): SignedMove => ({
    kind,
    hash: tx.hash,
    t: tx.time,
    by,
    from: by,
    to: null,
    token: 'USDC',
    amount: null,
    signedAt: null,
    ...rest,
  });
  // Done for a sub-account: it is in that one's list.
  if (a.fromSubAccount) return null;
  const to = a.destination?.toLowerCase() ?? null;
  const token = typeof a.token === 'string' ? sure(a.token.split(':')[0]) : 'USDC';
  switch (a.type) {
    case 'usdSend':
      return move('send', { to, amount: exact(a.amount) });
    case 'spotSend':
    case 'sendAsset':
    case 'sendToEvmWithData':
      return move('send', { to, token, amount: exact(a.amount) });
    case 'subAccountTransfer': {
      const sub = a.subAccountUser?.toLowerCase() ?? null;
      return a.isDeposit === false ? move('send', { from: sub ?? by, to: by, amount: micro }) : move('send', { to: sub, amount: micro });
    }
    case 'subAccountSpotTransfer': {
      const sub = a.subAccountUser?.toLowerCase() ?? null;
      return a.isDeposit === false
        ? move('send', { from: sub ?? by, to: by, token, amount: exact(a.amount) })
        : move('send', { to: sub, token, amount: exact(a.amount) });
    }
    case 'vaultTransfer':
      return move('vault', { to: a.vaultAddress?.toLowerCase() ?? null, amount: micro });
    case 'withdraw3':
      return a.time === undefined ? null : move('withdraw', { amount: exact(a.amount), signedAt: a.time });
    default:
      return null;
  }
}

export async function readSigned(venue: Reader, markets: Pick<Markets, 'assetName'>, address: string): Promise<Signed> {
  const answer = signedList.safeParse(await venue.explorer({ type: 'userDetails', user: address }));
  if (!answer.success) throw new VenueError('the explorer did not list what the address signed');
  const { txs } = answer.data;
  const done = txs.flatMap((tx) => {
    const parsed = action.safeParse(tx.action);
    return parsed.success && !tx.error ? [{ tx, action: parsed.data }] : [];
  });
  // The list also has what others sent to this address.
  const moves = done.flatMap(({ tx, action: a }) => moveOf(tx, a) ?? []);
  const orders = done.flatMap(({ tx, action: a }): SignedOrder[] =>
    a.type !== 'order' || tx.user.toLowerCase() !== address
      ? []
      : (a.orders ?? []).flatMap((order) => {
          const coin = markets.assetName(order.a);
          if (coin === null || !/^\d+(\.\d+)?$/.test(order.s)) return [];
          return [
            {
              hash: tx.hash,
              coin,
              buy: order.b,
              size: parseAmount(order.s),
              app: a.builder?.b.toLowerCase() ?? null,
              tenths: a.builder?.f ?? 0,
            },
          ];
        }),
  );
  return { moves, orders };
}

/** What went into staking, and what came back at the end of a withdrawal. What is staked with whom changes nothing here. */
export async function readStaking(venue: Reader, address: string): Promise<Staked[]> {
  return readStakes(await venue.info({ type: 'delegatorHistory', user: address })).flatMap(({ time: t, delta }): Staked[] => {
    if (delta.cDeposit !== undefined) return [{ t, amount: parseAmount(delta.cDeposit.amount), into: true }];
    if (delta.withdrawal?.phase === 'finalized') return [{ t, amount: parseAmount(delta.withdrawal.amount), into: false }];
    return [];
  });
}

/** TWAP orders, each with how far it got. The list has a line for its start and one for its end. */
export async function readTwapOrders(venue: Reader, address: string): Promise<Map<string, TwapOrder>> {
  const orders = new Map<string, TwapOrder>();
  for (const line of readOrders(await venue.info({ type: 'twapHistory', user: address }))) {
    if (line.twapId === undefined) continue;
    const running = line.status.status === 'activated';
    const id = String(line.twapId);
    if (running && orders.has(id)) continue;
    orders.set(id, {
      coin: line.state.coin,
      buy: line.state.side === 'B',
      start: line.state.timestamp,
      // In whole seconds, cut off.
      end: running ? null : line.time * 1_000 + 999,
      size: parseAmount(line.state.executedSz),
      value: parseAmount(line.state.executedNtl),
    });
  }
  return orders;
}

export interface Price {
  readonly range: readonly [Amount, Amount];
  readonly close: Amount;
}
/** By day. Null: nobody traded on it, which two answers have said. */
type Prices = ReadonlyMap<number, Price | null>;
interface Known {
  readonly days: Prices;
  /** Up to this day nothing changes any more: the same answer goes on after it. */
  readonly to: number;
}

/**
 * Prices of days that are over, shared by all records. A day is over when a later one stands in the same answer: whoever has seen that
 * one has seen all trades before it. The day that is still running, or that a server only seems to be at, is never kept. With a database
 * they outlive the process.
 */
export class DayPrices {
  private readonly known = new Map<string, Known>();
  constructor(private readonly db: Sql | null = null) {}

  async get(coin: string): Promise<Known | undefined> {
    const known = this.known.get(coin);
    if (known !== undefined || this.db === null) return known;
    const [row] = await this.db`SELECT to_day, days FROM day_prices WHERE coin = ${coin}`;
    if (row === undefined) return undefined;
    const days = storedPrices.parse(row.days);
    const read: Known = {
      days: new Map(
        days.map(([day, price]) => [
          day,
          price && { range: [parseAmount(price[0]), parseAmount(price[1])] as const, close: parseAmount(price[2]) },
        ]),
      ),
      to: Number(row.to_day),
    };
    this.known.set(coin, read);
    return read;
  }
  async keep(coin: string, { days, to }: Known): Promise<void> {
    const before = await this.get(coin);
    const closed = [...days].filter(([day]) => day <= to);
    const known: Known = { days: new Map([...(before?.days ?? []), ...closed]), to: Math.max(to, before?.to ?? -1) };
    this.known.set(coin, known);
    if (this.db === null) return;
    const text: z.infer<typeof storedPrices> = [...known.days].map(([day, price]) => [
      day,
      price && [formatAmount(price.range[0]), formatAmount(price.range[1]), formatAmount(price.close)],
    ]);
    await this.db`INSERT INTO day_prices (coin, to_day, days) VALUES (${coin}, ${known.to}, ${jsonOf(this.db, text)})
      ON CONFLICT (coin) DO UPDATE SET to_day = EXCLUDED.to_day, days = EXCLUDED.days`;
  }
  async forget(coin: string): Promise<void> {
    this.known.delete(coin);
    if (this.db !== null) await this.db`DELETE FROM day_prices WHERE coin = ${coin}`;
  }
}
async function readPrices(venue: Reader, coin: string, until: number): Promise<Known> {
  const candles = readCandles(await venue.info({ type: 'candleSnapshot', req: { coin, interval: '1d', startTime: 0, endTime: until } }));
  const days = new Map(
    candles.map((c) => [Math.floor(c.t / DAY), { range: [parseAmount(c.l), parseAmount(c.h)], close: parseAmount(c.c) }] as const),
  );
  return { days, to: Math.max(0, ...days.keys()) - 1 };
}

/** What the lookups for one record may cost at the venue. What was found is kept, so the next record goes on where this one stopped. */
const MAX_WEIGHT = 6_000;
export const RATE_DAYS = 20;
const PRICES = weightOf('candleSnapshot');
/** What each lookup costs. */
export const WEIGHT = {
  counterpart: weightOf('userNonFundingLedgerUpdates', 20),
  prices: PRICES,
  close: PRICES,
  estimate: PRICES,
  rates: weightOf('fundingHistory', 500),
  bridge: 0,
} as const;

/** What has been looked up for one record, on top of what is known already. */
export class Lookups {
  private readonly address: string;
  private readonly shared: DayPrices;
  /** Two answers that lack the same thing count as two only so long apart. */
  private readonly apartMs: number;
  private readonly counterparts = new Map<string, readonly Statement[]>();
  /** The rates of a day, and the hour they were asked for in. */
  private readonly rates = new Map<
    string,
    { readonly hour: number; readonly of: ReadonlyMap<number, { readonly t: number; readonly rate: Amount }> | null }
  >();
  /** The venue's clock, as last seen. */
  until = 0;
  /** `isOwn`: read for this record, so the day that is still running is in it as well. */
  private readonly prices = new Map<string, Known & { readonly isOwn: boolean }>();
  /** When an answer first lacked a day in the middle, by market and day. Stays when that answer is thrown away. */
  private readonly lacked = new Map<string, number>();
  private left = MAX_WEIGHT;
  /** There was more to look up than one record may cost. */
  short = false;

  constructor(
    private readonly db: Sql,
    private readonly venue: Reader,
    { address, shared, apartMs = 0 }: { address: string; shared: DayPrices; apartMs?: number },
  ) {
    this.address = address;
    this.shared = shared;
    this.apartMs = apartMs;
  }

  readonly counterpart = (address: string, hash: string): readonly Statement[] | undefined => this.counterparts.get(`${address} ${hash}`);
  readonly ratesOf = (coin: string, day: number): ReadonlyMap<number, { readonly t: number; readonly rate: Amount }> | null | undefined => {
    const known = this.rates.get(`${coin} ${day}`);
    // A day that is still running gets another rate with every hour, and one record can take longer than that.
    const isOld = known !== undefined && (known.of?.size ?? 0) < 24 && Math.floor(this.until / HOUR) > known.hour;
    return isOld ? undefined : known?.of;
  };
  readonly pricesOf = (coin: string, day: number): readonly [Amount, Amount] | null | undefined => {
    const known = this.prices.get(coin);
    if (known === undefined || (day > known.to && !known.isOwn)) return undefined;
    return known.days.get(day)?.range ?? null;
  };
  /** Null as well when the day is not over yet in the answer we have. */
  readonly close = (coin: string, day: number): Amount | null | undefined => {
    const known = this.prices.get(coin);
    if (known === undefined || (day > known.to && !known.isOwn)) return undefined;
    if (day > known.to) return null;
    if (!known.days.has(day)) return undefined;
    // A day without a trade has no price of its own. Then the one before it still stands.
    const last = [...known.days].reduce((best, [d, price]) => (price !== null && d <= day && d > best ? d : best), -1);
    return known.days.get(last)?.close ?? null;
  };
  readonly estimate = (coin: string, day: number): Amount | null | undefined => {
    const known = this.prices.get(coin);
    if (known === undefined) return undefined;
    const last = [...known.days].reduce((best, [d, price]) => (price !== null && d <= day && d > best ? d : best), -1);
    return known.days.get(last)?.close ?? null;
  };
  readonly isWaiting = (coin: string, day: number): boolean => {
    const known = this.prices.get(coin);
    return known !== undefined && known.isOwn && day > known.to && known.days.size > 0;
  };

  /** What it would cost to look all of this up, less what is known already: one figure for each question. */
  costOf(wants: readonly Want[]): number[] {
    const once = new Map<string, number>();
    for (const w of wants)
      if (w.kind === 'counterpart') {
        if (!this.counterparts.has(`${w.address} ${w.hash}`)) once.set(`${w.address} ${w.hash}`, WEIGHT.counterpart);
      } else if (w.kind === 'rates') {
        // One answer has the days from the one that is asked for, as in `find`.
        const isCovered = Array.from({ length: RATE_DAYS }, (_, i) => `rates ${w.coin} ${w.day - i}`).some((key) => once.has(key));
        if (!isCovered && this.ratesOf(w.coin, w.day) === undefined) once.set(`rates ${w.coin} ${w.day}`, WEIGHT.rates);
      } else if (w.kind !== 'bridge' && !this.prices.has(w.coin)) once.set(w.coin, WEIGHT.prices);
    const costs: number[] = [];
    let { left } = this;
    for (const cost of once.values()) if ((left -= cost) >= 0) costs.push(cost);
    return costs;
  }

  private pays(kind: Want['kind']): boolean {
    if (this.left < WEIGHT[kind]) {
      this.short = true;
      return false;
    }
    this.left -= WEIGHT[kind];
    return true;
  }

  /** Before another look: what did not fit is asked again, by this record and by all others. */
  async drop(suspects: readonly Want[]): Promise<void> {
    for (const s of suspects)
      if (s.kind === 'prices' || s.kind === 'close' || s.kind === 'estimate') {
        this.prices.delete(s.coin);
        await this.shared.forget(s.coin);
      } else if (s.kind === 'rates') {
        this.rates.delete(`${s.coin} ${s.day}`);
        await this.db`DELETE FROM funding_rates WHERE coin = ${s.coin} AND day = ${s.day}`;
      } else if (s.kind === 'counterpart') {
        this.counterparts.delete(`${s.address} ${s.hash}`);
        await this.db`DELETE FROM counterparts WHERE looked_up_for = ${this.address} AND hash = ${s.hash} AND address = ${s.address}`;
      } else await this.db`DELETE FROM bridge_proofs WHERE address = ${this.address} AND hash = ${s.hash}`;
  }

  private async findPrices(want: Want & { readonly kind: 'prices' | 'close' | 'estimate' }): Promise<boolean> {
    if (want.kind === 'close' && this.close(want.coin, want.day) !== undefined) return false;
    const known = this.prices.get(want.coin);
    const shared = known === undefined ? await this.shared.get(want.coin) : undefined;
    if (known === undefined && shared !== undefined) {
      this.prices.set(want.coin, { ...shared, isOwn: false });
      return true;
    }
    if (want.kind === 'estimate' && (known !== undefined || this.left < WEIGHT.estimate)) return false;
    if (!known?.isOwn) {
      if (!this.pays('prices')) return false;
      const read = await readPrices(this.venue, want.coin, this.until);
      await this.shared.keep(want.coin, read);
      this.prices.set(want.coin, { ...read, isOwn: true });
      return true;
    }
    // A day in the middle is not in the answer. Nobody traded on it, or the answer lacks it: another one tells, and not one of the same moment.
    if (want.kind !== 'close' || want.day > known.to || known.days.has(want.day)) return false;
    const key = `${want.coin} ${want.day}`;
    const since = this.lacked.get(key);
    if (since === undefined) this.lacked.set(key, ticks());
    if (since === undefined || ticks() - since < this.apartMs || !this.pays('prices')) return false;
    const again = await readPrices(this.venue, want.coin, this.until);
    if (want.day > again.to) return false;
    const both = { days: new Map([...known.days, ...again.days]), to: Math.min(known.to, again.to) };
    if (!both.days.has(want.day)) both.days.set(want.day, null);
    await this.shared.keep(want.coin, both);
    this.prices.set(want.coin, { ...both, isOwn: true });
    return true;
  }

  /** False: nothing new was found, so asking the judge again would change nothing. */
  async find(wants: readonly Want[]): Promise<boolean> {
    let found = false;
    // One question for one thing, however many checks need it.
    for (const want of new Map(wants.map((w) => [JSON.stringify(w), w])).values()) {
      if (want.kind === 'bridge') continue;
      if (want.kind === 'prices' || want.kind === 'close' || want.kind === 'estimate') {
        if (!(await this.findPrices(want))) continue;
      } else if (want.kind === 'counterpart') {
        const key = `${want.address} ${want.hash}`;
        if (this.counterparts.has(key)) continue;
        const rows = await this
          .db`SELECT time_ms, delta FROM counterparts WHERE looked_up_for = ${this.address} AND hash = ${want.hash} AND address = ${want.address} ORDER BY position`;
        if (rows.length === 0 && !this.pays('counterpart')) continue;
        let same = rows.map((r) => ({ time: Number(r.time_ms), delta: objectOf(r.delta) }));
        if (rows.length === 0) {
          const request = { type: 'userNonFundingLedgerUpdates', user: want.address, startTime: want.t, endTime: want.t };
          same = readLedger(await this.venue.info(request, 20)).filter((l) => l.hash === want.hash);
          for (const [position, l] of same.entries())
            await this.db`INSERT INTO counterparts (looked_up_for, address, hash, position, time_ms, delta)
              VALUES (${this.address}, ${want.address}, ${want.hash}, ${position}, ${l.time}, ${jsonOf(this.db, l.delta)}) ON CONFLICT DO NOTHING`;
        }
        this.counterparts.set(
          key,
          same.map((l) => ({ t: l.time, raw: canonical(l.delta) })),
        );
      } else {
        if (this.ratesOf(want.coin, want.day) !== undefined) continue;
        type Rate = readonly [t: number, rate: string];
        const keep = (day: number, rates: readonly Rate[]): void =>
          void this.rates.set(`${want.coin} ${day}`, {
            hour: Math.floor(this.until / HOUR),
            of:
              rates.length === 0 ? null : new Map(rates.map(([t, rate]) => [Math.floor(t / HOUR) * HOUR, { t, rate: parseAmount(rate) }])),
          });
        const [row] = await this.db`SELECT rates FROM funding_rates WHERE coin = ${want.coin} AND day = ${want.day}`;
        if (row !== undefined) keep(want.day, storedRates.parse(row.rates));
        else {
          if (!this.pays('rates')) continue;
          // External: 500 rows an answer, which are 20 days. Asked for in one go, because the next day is mostly wanted as well.
          const start = want.day * DAY;
          const list = readRates(
            await this.venue.info({ type: 'fundingHistory', coin: want.coin, startTime: start, endTime: start + RATE_DAYS * DAY - 1 }, 500),
          );
          for (let day = want.day; day < want.day + RATE_DAYS; day++) {
            const rates = list.filter((r) => Math.floor(r.time / DAY) === day).map((r) => [r.time, r.fundingRate] as const);
            // A day that is not over has no answer yet, unless it was asked for.
            if (day !== want.day && rates.length < 24) continue;
            keep(day, rates);
            if (rates.length === 24)
              await this
                .db`INSERT INTO funding_rates (coin, day, rates) VALUES (${want.coin}, ${day}, ${jsonOf(this.db, rates)}) ON CONFLICT DO NOTHING`;
          }
        }
      }
      found = true;
    }
    return found;
  }
}
