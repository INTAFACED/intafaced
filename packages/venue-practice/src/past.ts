import { abs, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  AddressReader,
  type RealCoins,
  type RealFill,
  type RealFunding,
  type RealLines,
  type RealMove,
  type RealPoint,
  type RealRecord,
} from '@intafaced/address-reader';
import {
  COPIED,
  type AccountCopyPast,
  type UserVenueArrival,
  type UserVenueDeparture,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueOwnMove,
} from '@intafaced/venue-contracts';
import { hourOf } from './account.js';
import { coinSymbol } from './coins.js';
import { DOLLAR, isDollar, OWNABLE } from './copy.js';
import type { Took } from './copies.js';
import { ASSET } from './engine.js';
import { symbolOf } from './market.js';

export type PastReads = Pick<AddressReader, 'coins' | 'fills' | 'funding' | 'moves' | 'record'>;

export interface PastPoint {
  readonly at: number;
  readonly value: Amount;
  readonly pnl: Amount;
}

/** Money that came to the account there or left it, without a trade. */
export type PastMove =
  | { readonly is: 'arrival'; readonly row: UserVenueArrival }
  | { readonly is: 'departure'; readonly row: UserVenueDeparture }
  | { readonly is: 'own'; readonly row: UserVenueOwnMove };

/** What happened there before the copy, in the words of this exchange. None of it moved a dollar here. */
export interface Past {
  readonly told: AccountCopyPast;
  readonly fills: readonly UserVenueFill[];
  readonly fundings: readonly UserVenueFundingPayment[];
  readonly moves: readonly PastMove[];
  readonly points: readonly PastPoint[];
}

export interface Unread {
  readonly no: number;
  readonly address: string;
  /** When it was read. Up to here it happened there, and from here on it happens on the copy, however long the person took for their yes. */
  readonly at: Date;
  /** What trading futures had ever made there by then. Null: not known. */
  readonly futures: Amount | null;
  /** What the copy was worth when it opened, and what it counted as made then. The line from before ends there. */
  readonly begins: { readonly value: Amount; readonly pnl: Amount } | null;
}

export interface PastsDeps {
  readonly now: () => number;
  /** Copies whose past isn't here yet, those made last first. */
  readonly missing: () => readonly Unread[];
  /** Writes it all at once, and once only. */
  readonly keep: (no: number, past: Past) => void;
  readonly cloidOf: (no: number, orderId: string) => string;
  /** What the copy counts as made now, while nothing was done on it. Null: something was, or a price is away. */
  readonly madeNow: (no: number) => Amount | null;
  readonly warn: (message: string) => void;
  readonly took?: Took;
}

const DAY_MS = 86_400_000;
/** Where the exchange tells of no trade at all. */
const FUNDING_DAYS = 30;
/** The longest line the app draws goes back so far, and every move in it has to be told. */
const MOVES_DAYS = 366;
/** The copy and the account there go apart once somebody trades on one of them. So long after the reading they are still the same. */
const SAME_MS = 10 * 60_000;
/** The exchange lists a withdrawal four to nine minutes after its dollars left (seen on 314 of them, 24 Dec 2026). */
const LISTED_LATE_MS = 15 * 60_000;
/** A dollar, in thousandths of what was listed. */
const DOLLAR_OFF = parseAmount('1000');
const AGAIN_MS = 60_000;
const TRIES = 5;

/**
 * Reads what happened on a public account before it was copied, one account after the other. It stands beside what happens here and never in it:
 * no fee tier, no daily limit and no notice looks at it. A stop at any moment leaves an account without its past, and the next start reads it.
 */
export class AccountPasts {
  private running = false;
  private againAt = 0;
  private readonly failed = new Map<number, { readonly tries: number; readonly againAt: number }>();

  constructor(
    private readonly reads: PastReads,
    private readonly deps: PastsDeps,
  ) {}

  /** What to say while it isn't here. */
  notHere(no: number): 'coming' | 'missing' {
    return (this.failed.get(no)?.tries ?? 0) >= TRIES ? 'missing' : 'coming';
  }

  /** Somebody made a copy. */
  wake(): void {
    this.againAt = 0;
    this.tick();
  }

  tick(): void {
    if (this.running || this.deps.now() < this.againAt) return;
    this.running = true;
    void this.work().finally(() => (this.running = false));
  }

  private next(): Unread | null {
    const now = this.deps.now();
    let soonest = Number.POSITIVE_INFINITY;
    for (const one of this.deps.missing()) {
      const { tries, againAt } = this.failed.get(one.no) ?? { tries: 0, againAt: 0 };
      if (tries >= TRIES) continue;
      if (againAt <= now) return one;
      soonest = Math.min(soonest, againAt);
    }
    this.againAt = soonest;
    return null;
  }

  private async work(): Promise<void> {
    for (let one = this.next(); one; one = this.next()) {
      const { no } = one;
      try {
        this.deps.keep(no, await this.read(one));
        this.failed.delete(no);
      } catch (error) {
        const tries = (this.failed.get(no)?.tries ?? 0) + 1;
        this.failed.set(no, { tries, againAt: this.deps.now() + AGAIN_MS * 2 ** (tries - 1) });
        this.deps.warn(`the past of a copy was not read: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async read({ no, address, at, futures, begins }: Unread): Promise<Past> {
    const { now, took } = this.deps;
    const began = now();
    const record = await this.reads.record(address, 'past');
    const recorded = now();
    // The record ends with the moment it was asked, so what the copy has made by then is taken before anything else is waited for.
    const [made, soon] = [this.deps.madeNow(no), this.deps.now() - at.getTime() < SAME_MS];
    const [fills, coins, moves] = await Promise.all([
      this.reads.fills(address),
      this.reads.coins(),
      this.reads.moves(address, at.getTime() - MOVES_DAYS * DAY_MS),
    ]);
    // As far back as the trades: what one of them came to is wrong without the funding it paid.
    const since = fills.fromMs ?? fills.lines[0]?.atMs ?? at.getTime() - FUNDING_DAYS * DAY_MS;
    const listed = now();
    const funding = await this.reads.funding(address, since);
    took?.('past', {
      behindMs: began - at.getTime(),
      recordMs: recorded - began,
      listsMs: listed - recorded,
      fundingMs: now() - listed,
      fills: fills.lines.length,
      fundings: funding.lines.length,
      moves: moves.lines.length,
    });
    const traded = fills.lines.some((one) => one.atMs > at.getTime() && !isCoin(one, coins));
    const kept = futures === null ? null : sub(futures, record.now.futures);
    // While nobody traded on either of the two, the copy knows it to the second. After a while a market that isn't here has moved as well.
    const same = begins === null || made === null || traded ? null : sub(begins.pnl, made);
    const madeThen = soon ? (same ?? kept) : (kept ?? same);
    return pastOf({ record, fills, coins, funding, moves }, { at, begins, madeThen, cloidOf: (id) => this.deps.cloidOf(no, id) });
  }
}

interface RealPast {
  readonly record: RealRecord;
  readonly fills: RealLines<RealFill>;
  readonly coins: RealCoins;
  readonly funding: RealLines<RealFunding>;
  readonly moves: RealLines<RealMove>;
}

const when = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));

/** The coin that is owned here for what the exchange names there. Null: nobody can own it here, or two of its tokens have that name. */
function coinNamed(name: string, { named }: RealCoins): string | null {
  const token = named.get(name) ?? null;
  if (token === null) return null;
  return isDollar(token) ? ASSET : (OWNABLE.get(token) ?? null);
}

/** It was bought or sold itself, and no future on it. A prediction market that has ended is priced no more, and is still none. */
const isCoin = ({ coin }: RealFill, { pairs }: RealCoins): boolean => pairs.has(coin) || AddressReader.isPrediction(coin);

/** What one trade of a coin is here. Null: it was a coin that nobody can own here, or it was paid in another dollar, whose sums would stand among dollars. */
function coinTraded({ coin }: RealFill, { pairs }: RealCoins): string | null {
  const pair = pairs.get(coin);
  return pair && pair.paidIn === DOLLAR ? (OWNABLE.get(pair.token) ?? null) : null;
}

/** One dollar for another. Here they are one. */
const isSwap = ({ coin }: RealFill, { pairs }: RealCoins): boolean => {
  const pair = pairs.get(coin);
  return pair !== undefined && isDollar(pair.token) && isDollar(pair.paidIn);
};

export function pastOf(
  { record, fills, coins, funding, moves: told }: RealPast,
  into: Pick<Unread, 'at' | 'begins'> & {
    /** What trading futures had made at the reading, counted as the record does: up to its end. Null: not known, and then there is no line. */
    readonly madeThen: Amount | null;
    readonly cloidOf: (orderId: string) => string;
  },
): Past {
  const until = into.at.getTime();
  const moves = { ...told, lines: whenLeft(record, told.lines) };
  const before = <T extends { readonly atMs: number }>(rows: readonly T[]): T[] => rows.filter(({ atMs }) => atMs <= until);
  const listed = before(fills.lines);
  const made = listed.flatMap((fill): UserVenueFill[] => {
    const coin = isCoin(fill, coins) ? coinTraded(fill, coins) : undefined;
    if (coin === undefined ? fill.feeCoin !== ASSET : coin === null) return [];
    return [
      {
        fillId: `${COPIED}${fill.id}:${fill.side}`,
        venueClientOrderId: into.cloidOf(fill.orderId),
        symbol: coin ? coinSymbol(coin) : symbolOf(fill.coin),
        side: fill.side,
        price: fill.price,
        amount: fill.size,
        role: fill.taker ? 'taker' : 'maker',
        venueFee: fill.fee,
        // Whoever brought that order there earned its part of the fee. Nobody here did.
        builderFee: ZERO,
        feeAsset: coin && fill.feeCoin !== ASSET ? coin : ASSET,
        realisedPnl: coin ? null : fill.made,
        filledAt: new Date(fill.atMs),
        ...(coin ? {} : { positionBefore: fill.before }),
        ...(fill.liquidates ? { origin: 'liquidation' as const } : {}),
      },
    ];
  });
  // The copy pays for every full hour after the one it was read in (`fundedThrough`), so exactly those hours are left out here.
  const paid = funding.lines
    .filter(({ atMs }) => hourOf(atMs) <= hourOf(until))
    .map((one): UserVenueFundingPayment => ({
      paymentId: `${COPIED}${one.coin}:${one.atMs}`,
      symbol: symbolOf(one.coin),
      side: one.size < ZERO ? 'short' : 'long',
      size: abs(one.size),
      markPrice: null,
      rate: one.rate,
      amount: one.amount,
      asset: ASSET,
      periodAt: new Date(one.atMs),
    }));
  const came = before(moves.lines).flatMap((one) => moveOf(one, coins));
  return {
    told: {
      state: 'here',
      trades: made.length,
      tradesFrom: when(fills.fromMs),
      fundingFrom: when(funding.fromMs),
      left: listed.length - made.length,
    },
    fills: made,
    fundings: paid,
    moves: came,
    points:
      into.begins && into.madeThen !== null
        ? lineTo({ record, fills, coins, moves }, { until, begins: into.begins, madeThen: into.madeThen }, dollarsOf(made, came))
        : [],
  };
}

/**
 * Money that came or left there, as this exchange tells of its own. A coin that nobody can own here moved no dollar and isn't told. Neither is
 * what went to the person's own stake, as with an account that isn't a copy: nobody else got it.
 */
function moveOf(one: RealMove, coins: RealCoins): PastMove[] {
  const asset = coinNamed(one.coin, coins);
  if (asset === null || one.what === 'staking') return [];
  const [id, amount, at] = [`${COPIED}${one.id}`, abs(one.amount), new Date(one.atMs)];
  const feeAsset = one.fee === ZERO ? null : coinNamed(one.feeCoin, coins);
  const cost = feeAsset === null ? {} : { accountFee: one.fee };
  if (one.what === 'vault' || one.what === 'sub_account')
    return [
      {
        is: 'own',
        row: {
          moveId: id,
          with: one.what,
          direction: one.amount < ZERO ? 'out' : 'in',
          asset,
          amount,
          place: one.other ?? '',
          movedAt: at,
          ...cost,
        },
      },
    ];
  if (one.amount >= ZERO)
    return [
      { is: 'arrival', row: { arrivalId: id, kind: one.what === 'deposit' ? 'deposit' : 'transfer_in', asset, amount, arrivedAt: at } },
    ];
  return [
    {
      is: 'departure',
      row: {
        departureId: id,
        kind: one.what === 'withdrawal' ? 'withdrawal' : 'transfer_out',
        asset,
        amount,
        destination: one.other,
        leftAt: at,
        ...cost,
        ...(feeAsset === null || feeAsset === asset ? {} : { accountFeeAsset: feeAsset }),
      },
    },
  ];
}

/** What each of them did to the dollars, by its time. What trading futures made is in the record and in none of these. */
function dollarsOf(fills: readonly UserVenueFill[], moves: readonly PastMove[]): { readonly atMs: number; readonly amount: Amount }[] {
  const traded = fills.flatMap((one) => {
    if (one.positionBefore !== undefined) return [];
    const paid = mul(one.price, one.amount, 'half-up');
    const fee = one.feeAsset === ASSET ? one.venueFee : ZERO;
    return [{ atMs: one.filledAt.getTime(), amount: (one.side === 'buy' ? -paid : paid) - fee }];
  });
  const moved = moves.map(({ is, row }) => {
    const [atMs, into] =
      is === 'arrival'
        ? [row.arrivedAt.getTime(), true]
        : is === 'departure'
          ? [row.leftAt.getTime(), false]
          : [row.movedAt.getTime(), row.direction === 'in'];
    const fee =
      is !== 'arrival' && ('accountFeeAsset' in row ? row.accountFeeAsset : row.asset) === ASSET ? (row.accountFee ?? ZERO) : ZERO;
    return { atMs, amount: (row.asset !== ASSET ? ZERO : into ? row.amount : -row.amount) - fee };
  });
  return [...traded, ...moved].filter(({ amount }) => amount !== ZERO);
}

/** Whether what the exchange counts for the address went from one point to the next by exactly these moves. */
function explains(moves: readonly RealMove[], a: RealPoint, b: RealPoint): boolean {
  const jump = sub(sub(b.worth, b.made), sub(a.worth, a.made));
  const sum = moves.reduce((all, one) => all + one.worth, ZERO);
  // A coin counts at the price of its own second there. What lies in a vault may count for the address or not.
  const apart = moves.reduce((all, one) => (one.what === 'vault' ? all + one.amount - one.fee : all), ZERO);
  const near = (listed: Amount): boolean => abs(sub(jump, listed)) * 1_000n <= abs(listed) + DOLLAR_OFF;
  return near(sum) || near(sum + apart);
}
const between = (moves: readonly RealMove[], a: RealPoint, b: RealPoint): RealMove[] =>
  moves.filter(({ atMs }) => atMs > a.atMs && atMs <= b.atMs);

/** The same moves. A withdrawal whose dollars were gone from the record before the exchange listed it has the time of that point. */
function whenLeft({ points }: RealRecord, listed: readonly RealMove[]): readonly RealMove[] {
  let moves = listed;
  for (const [i, b] of points.entries()) {
    const a = points[i - 1];
    if (!a || explains(between(moves, a, b), a, b)) continue;
    const late = moves.filter(({ what, atMs }) => what === 'withdrawal' && atMs > b.atMs && atMs <= b.atMs + LISTED_LATE_MS);
    const gone = late.map((_, n) => late.slice(0, n + 1)).find((some) => explains([...between(moves, a, b), ...some], a, b));
    if (gone) moves = moves.map((one) => (gone.includes(one) ? { ...one, atMs: b.atMs } : one));
  }
  return moves;
}

/** From this moment on, every jump in what the exchange counts for the address is one of the moves it lists. */
function explainedFrom({ points }: RealRecord, { fromMs, lines }: RealLines<RealMove>): number {
  let to = points.at(-1)?.atMs ?? 0;
  for (const [i, a] of [...points.entries()].slice(0, -1).reverse()) {
    const b = points[i + 1] ?? a;
    if (a.atMs < (fromMs ?? 0) || !explains(between(lines, a, b), a, b)) return to;
    to = a.atMs;
  }
  return to;
}

/**
 * What the account was worth, up to where the copy begins: from what it is worth there back through what trading futures made, and every
 * dollar that came, left or was traded for a coin. So the lists told beside it explain it to the last cent, whatever else the exchange counts
 * for that address. It begins where a move is missing from them.
 */
function lineTo(
  { record, fills, coins, moves }: Pick<RealPast, 'record' | 'fills' | 'coins' | 'moves'>,
  { until, begins, madeThen }: { readonly until: number; readonly begins: NonNullable<Unread['begins']>; readonly madeThen: Amount },
  dollars: readonly { readonly atMs: number; readonly amount: Amount }[],
): PastPoint[] {
  const traded = fills.lines.filter((fill) => fill.atMs <= until && isCoin(fill, coins));
  const missing = traded.findLast((fill) => coinTraded(fill, coins) === null && !isSwap(fill, coins));
  // Who has only dollars and futures needs no older trade told: what those made is in the record.
  const alone = traded.length === 0 && abs(sub(record.points.at(-1)?.worth ?? ZERO, begins.value)) * 100n <= abs(begins.value);
  const from = Math.max(explainedFrom(record, moves), missing ? missing.atMs + 1 : 0, alone ? 0 : (fills.fromMs ?? 0));
  const line: PastPoint[] = [];
  const later = dollars.toSorted((a, b) => b.atMs - a.atMs);
  let moved = ZERO;
  for (const one of record.futures.toReversed()) {
    if (one.atMs > until) continue;
    if (one.atMs < from) break;
    for (let next = later[0]; next && next.atMs > one.atMs; next = later[0]) {
      moved += next.amount;
      later.shift();
    }
    const pnl = begins.pnl + one.made - madeThen;
    const value = begins.value + (pnl - begins.pnl) - moved;
    if (value < ZERO) break;
    line.push({ at: one.atMs, value, pnl });
  }
  return line.reverse();
}
