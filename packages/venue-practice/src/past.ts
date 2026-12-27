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
  type RealTrades,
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
import { HOUR_MS, hourOf } from './account.js';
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
  readonly told: Omit<AccountCopyPast, 'older'>;
  /** Older funding isn't here yet and is still to be read, back to here. */
  readonly olderTo: Date | null;
  readonly fills: readonly UserVenueFill[];
  readonly fundings: readonly UserVenueFundingPayment[];
  readonly moves: readonly PastMove[];
  readonly points: readonly PastPoint[];
}

/** An account as it was read, whose time before that is asked for. */
export interface Before {
  readonly address: string;
  /** When it was read. Up to here it happened there, and from here on it happens on the copy, however long the person took for their yes. */
  readonly at: Date;
  /** Its open trades then. Each of them pays or gets funding every hour, so they say how long a time one answer holds. */
  readonly positions: number;
  /** The newest end of its trades, where that came with the account. */
  readonly newest?: RealTrades | undefined;
}

export interface Unread extends Before {
  readonly no: number;
  /** What trading futures had ever made there by then. Null: not known. */
  readonly futures: Amount | null;
  /** What the copy was worth when it opened, and what it counted as made then. The line from before ends there. */
  readonly begins: { readonly value: Amount; readonly pnl: Amount } | null;
}

/** The funding from before `from` isn't here yet. It is asked for as far back as `to`. */
export interface Older {
  readonly no: number;
  readonly address: string;
  readonly positions: number;
  readonly from: Date;
  readonly to: Date;
}
/** A part of it. `after`: where the funding that was here already begins. */
export interface OlderPart {
  readonly after: Date;
  readonly from: Date;
  readonly olderTo: Date | null;
  readonly fundings: readonly UserVenueFundingPayment[];
}

export interface PastsDeps {
  readonly now: () => number;
  /** Copies whose past isn't here yet, those made last first. */
  readonly missing: () => readonly Unread[];
  /** Writes the past at once, and once only. */
  readonly keep: (no: number, past: Past) => void;
  /** Copies whose oldest funding isn't here yet, those made last first. */
  readonly older: () => readonly Older[];
  readonly keepOlder: (no: number, part: OlderPart) => void;
  readonly cloidOf: (no: number, orderId: string) => string;
  /** What the copy counts as made now, while nothing was done on it. Null: something was, or a price is away. */
  readonly madeNow: (no: number) => Amount | null;
  readonly warn: (message: string) => void;
  readonly took?: Took;
}

const DAY_MS = 24 * HOUR_MS;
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
 * The first screen tells the last 24 hours, from a moment up to an hour before they begin. One answer holds them, and up to weeks before; for many open
 * trades it takes some more, all asked at once. Every question more would be one less for whoever copies an account in the same minute.
 */
const [SHOWN_FIRST_HOURS, FIRST_ASKED_MOST] = [26, 8];
/** External: an answer holds 500 lines. A little less is asked for, because a trade may have been open that is closed now. */
const LINES_ASKED = 450;
/** Older funding is asked for this often at most, for one account. After a time the exchange sums it up to a day each, so that is a long time. */
const OLDER_ASKED_MOST = 16;
/** What was read and not copied is forgotten after this long, as the reading itself is. */
const BEGUN_MS = 15 * 60_000;
const BEGUN_MOST = 50;

const hoursIn = (positions: number): number => Math.max(1, Math.floor(LINES_ASKED / Math.max(1, positions)));

/** What waits to be read, one after the other. One that failed is tried again later, and after some tries no more. */
class Waiting<T extends { readonly no: number }> {
  private running = false;
  private againAt = 0;
  private readonly failed = new Map<number, { readonly tries: number; readonly againAt: number }>();

  constructor(
    private readonly all: () => readonly T[],
    private readonly read: (one: T) => Promise<void>,
    private readonly deps: Pick<PastsDeps, 'now' | 'warn'>,
  ) {}

  gaveUp(no: number): boolean {
    return (this.failed.get(no)?.tries ?? 0) >= TRIES;
  }

  wake(): void {
    this.againAt = 0;
    this.tick();
  }

  tick(): void {
    if (this.running || this.deps.now() < this.againAt) return;
    this.running = true;
    void this.work().finally(() => (this.running = false));
  }

  private next(): T | null {
    const now = this.deps.now();
    let soonest = Number.POSITIVE_INFINITY;
    for (const one of this.all()) {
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
        await this.read(one);
        this.failed.delete(no);
      } catch (error) {
        const tries = (this.failed.get(no)?.tries ?? 0) + 1;
        this.failed.set(no, { tries, againAt: this.deps.now() + AGAIN_MS * 2 ** (tries - 1) });
        this.deps.warn(`the past of a copy was not read: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

/** All the first screen needs of the time before. */
interface First extends RealPast {
  /** What the copy counts as made when the record was asked. Null: not known. */
  readonly made: Amount | null;
  /** The record was asked so soon after the account that both were still the same. */
  readonly soon: boolean;
}
interface Begun {
  readonly first: Promise<First>;
  readonly since: number;
  is: First | null;
}
const keyOf = ({ address, at }: Before): string => `${address}:${at.getTime()}`;

/**
 * Reads what happened on a public account before it was copied. It stands beside what happens here and never in it: no fee tier, no daily limit and
 * no notice looks at it. All that the first screen shows is read while the account itself is, so it is there with the copy. Older funding follows
 * by itself, the newest first. A stop at any moment leaves an account without a part of it, and the next start reads that part.
 */
export class AccountPasts {
  private readonly begun = new Map<string, Begun>();
  private readonly firsts: Waiting<Unread>;
  private readonly olders: Waiting<Older>;
  /** How often older funding was asked for, and how long a time the next answer should hold. */
  private readonly paces = new Map<number, { readonly asked: number; readonly hours: number }>();

  constructor(
    private readonly reads: PastReads,
    private readonly deps: PastsDeps,
  ) {
    this.firsts = new Waiting(deps.missing, (one) => this.readFirst(one), deps);
    this.olders = new Waiting(deps.older, (one) => this.readOlder(one), deps);
  }

  /** What to say while it isn't here. */
  notHere(no: number): 'coming' | 'missing' {
    return this.firsts.gaveUp(no) ? 'missing' : 'coming';
  }

  /** Whether the older funding that isn't here still comes. */
  olderComes(no: number): boolean {
    return !this.olders.gaveUp(no);
  }

  /**
   * Somebody looks at this account and may copy it, so its past is read at once. `record`: it is asked for anyway. `made`: what a copy of it would
   * count as made now. It ends when everything is there or something didn't come, and then it is read again once the copy stands.
   */
  async begin(one: Before, record: Promise<RealRecord>, made: () => Amount | null): Promise<void> {
    const key = keyOf(one);
    const known = this.begun.get(key);
    const begun = known ?? { first: this.first(one, { record, made, turn: 'person' }), since: this.deps.now(), is: null };
    this.begun.set(key, begun);
    for (const [old] of [...this.begun].slice(0, Math.max(0, this.begun.size - BEGUN_MOST))) this.begun.delete(old);
    await begun.first.then(
      (first) => {
        begun.is = first;
        this.keepBegun();
      },
      () => this.begun.delete(key),
    );
  }

  /** Somebody made a copy. */
  wake(): void {
    this.keepBegun();
    this.firsts.wake();
    this.olders.wake();
  }

  tick(): void {
    const old = this.deps.now() - BEGUN_MS;
    for (const [key, { since }] of this.begun) if (since < old) this.begun.delete(key);
    this.firsts.tick();
    this.olders.tick();
  }

  /** Whoever copies an account whose past was read already has both in the same moment. */
  private keepBegun(): void {
    if (this.begun.size === 0) return;
    for (const one of this.deps.missing()) {
      const first = this.begun.get(keyOf(one))?.is;
      if (first) this.keep(one, first);
    }
  }

  private async readFirst(one: Unread): Promise<void> {
    const { now, madeNow } = this.deps;
    // While its person waits for it, it comes before what nobody waits for.
    const turn = now() - one.at.getTime() < SAME_MS ? 'person' : 'past';
    const alone = () => this.first(one, { record: this.reads.record(one.address, turn), made: () => madeNow(one.no), turn });
    const first = await (this.begun.get(keyOf(one))?.first.catch(alone) ?? alone());
    // It may be there since: whoever began it writes it down as well.
    if (this.deps.missing().some(({ no }) => no === one.no)) this.keep(one, first);
  }

  private async first(
    { address, at, positions, newest }: Before,
    from: { readonly record: Promise<RealRecord>; readonly made: () => Amount | null; readonly turn: 'person' | 'past' },
  ): Promise<First> {
    const { now, took } = this.deps;
    const { turn } = from;
    const began = now();
    // The record ends with the moment it was asked, so what the copy has made by then is taken before anything else is waited for.
    const recorded = from.record.then((record) => ({ record, made: from.made(), soon: now() - at.getTime() < SAME_MS }));
    const [told, fills, coins, moves, paid] = await Promise.all([
      recorded,
      this.reads.fills(address, turn, { newest }),
      this.reads.coins(),
      this.reads.moves(address, at.getTime() - MOVES_DAYS * DAY_MS, turn),
      this.lastDays({ address, at, positions }, turn),
    ]);
    // As far back as the trades, rounded down to 00:00 UTC so older daily-aggregated opening-day funding rows are fetched.
    const rawSince = fills.fromMs ?? fills.lines[0]?.atMs ?? at.getTime() - FUNDING_DAYS * DAY_MS;
    const since = Math.floor(rawSince / DAY_MS) * DAY_MS;
    took?.('past', {
      behindMs: began - at.getTime(),
      tookMs: now() - began,
      fills: fills.lines.length,
      fundings: paid.lines.length,
      fundingHours: Math.round((at.getTime() - paid.fromMs) / HOUR_MS),
      moves: moves.lines.length,
    });
    const funding = { fromMs: Math.max(paid.fromMs, since), lines: paid.lines };
    return { ...told, fills, coins, moves, funding, olderMs: paid.fromMs > since ? since : null };
  }

  /** The funding of the last days, up to the end of the hour of the reading: the copy pays from the next one on. */
  private async lastDays({ address, at, positions }: Before, turn: 'person' | 'past'): Promise<{ fromMs: number; lines: RealFunding[] }> {
    const hours = hoursIn(positions);
    const end = hourOf(at.getTime()) + HOUR_MS;
    const spans = Array.from({ length: Math.min(FIRST_ASKED_MOST, Math.ceil(SHOWN_FIRST_HOURS / hours)) }, (_, i) => ({
      fromMs: end - (i + 1) * hours * HOUR_MS,
      untilMs: end - i * hours * HOUR_MS - 1,
    }));
    const answers = await Promise.all(spans.map(async (span) => ({ span, lines: await this.reads.funding(address, span, turn) })));
    let [fromMs, lines]: [number, readonly RealFunding[]] = [end, []];
    for (const one of answers) {
      if (one.lines === null) break;
      [fromMs, lines] = [one.span.fromMs, [...one.lines, ...lines]];
    }
    return { fromMs, lines: [...lines] };
  }

  private async readOlder({ no, address, positions, from, to }: Older): Promise<void> {
    const { asked, hours } = this.paces.get(no) ?? { asked: 0, hours: hoursIn(positions) };
    const [untilMs, last] = [from.getTime() - 1, Math.floor(to.getTime() / DAY_MS) * DAY_MS];
    const fromMs = Math.max(last, from.getTime() - hours * HOUR_MS);
    const lines = await this.reads.funding(address, { fromMs, untilMs }, 'past');
    const all = asked + 1 + Math.floor((lines?.length ?? 0) / 500);
    const end = lines === null || fromMs === last || all >= OLDER_ASKED_MOST;
    const next = lines?.length ? Math.floor((hours * LINES_ASKED) / lines.length) : hours * 4;
    if (end) this.paces.delete(no);
    else this.paces.set(no, { asked: all, hours: Math.max(1, Math.min(next, hours * 4)) });
    const begins = lines === null ? from : new Date(fromMs);
    this.deps.keepOlder(no, { after: from, from: begins, olderTo: end ? null : to, fundings: paidOf(lines ?? []) });
  }

  private keep({ no, at, futures, begins }: Unread, first: First): void {
    const { record, fills, coins, made, soon } = first;
    const traded = fills.lines.some((one) => one.atMs > at.getTime() && !isCoin(one, coins));
    const kept = futures === null ? null : sub(futures, record.now.futures);
    // While nobody traded on either of the two, the copy knows it to the second. After a while a market that isn't here has moved as well.
    const same = begins === null || made === null || traded ? null : sub(begins.pnl, made);
    const madeThen = soon ? (same ?? kept) : (kept ?? same);
    this.deps.keep(no, pastOf(first, { at, begins, madeThen, cloidOf: (id) => this.deps.cloidOf(no, id) }));
    this.olders.wake();
  }
}

interface RealPast {
  readonly record: RealRecord;
  readonly fills: RealLines<RealFill>;
  readonly coins: RealCoins;
  readonly funding: RealLines<RealFunding>;
  /** Older funding than that is there and wasn't read yet, back to here. */
  readonly olderMs?: number | null;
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
export const isCoin = ({ coin }: RealFill, { pairs }: RealCoins): boolean => pairs.has(coin) || AddressReader.isPrediction(coin);

/** What one trade of a coin is here. Null: it was a coin that nobody can own here, or it was paid in another dollar, whose sums would stand among dollars. */
export function coinTraded({ coin }: RealFill, { pairs }: RealCoins): string | null {
  const pair = pairs.get(coin);
  return pair && pair.paidIn === DOLLAR ? (OWNABLE.get(pair.token) ?? null) : null;
}

/** One dollar for another. Here they are one. */
const isSwap = ({ coin }: RealFill, { pairs }: RealCoins): boolean => {
  const pair = pairs.get(coin);
  return pair !== undefined && isDollar(pair.token) && isDollar(pair.paidIn);
};

/** What holding a position cost, as this exchange tells its own. */
const paidOf = (lines: readonly RealFunding[]): UserVenueFundingPayment[] =>
  lines.map((one) => ({
    paymentId: `${COPIED}${one.coin}:${one.atMs}`,
    symbol: symbolOf(one.coin),
    side: one.size < ZERO ? 'short' : 'long',
    size: abs(one.size),
    markPrice: null,
    rate: one.rate,
    amount: one.amount,
    asset: ASSET,
    periodAt: new Date(one.atMs),
    ...(one.samples !== undefined && one.samples > 1 ? { samples: one.samples } : {}),
  }));

export function pastOf(
  { record, fills, coins, funding, olderMs = null, moves: told }: RealPast,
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
  const paid = paidOf(funding.lines.filter(({ atMs }) => hourOf(atMs) <= hourOf(until)));
  const came = before(moves.lines).flatMap((one) => moveOf(one, coins));
  return {
    told: {
      state: 'here',
      trades: made.length,
      tradesFrom: when(fills.fromMs),
      fundingFrom: when(funding.fromMs),
      left: listed.length - made.length,
    },
    olderTo: when(olderMs),
    fills: made,
    fundings: paid,
    moves: came,
    points:
      into.begins && into.madeThen !== null
        ? lineTo({ record, fills, coins, moves }, { until, begins: into.begins, madeThen: into.madeThen }, dollarsOf(made, came))
        : [],
  };
}

/** Money that came or left there, as this exchange tells of its own. A coin that nobody can own here moved no dollar and isn't told. */
function moveOf(one: RealMove, coins: RealCoins): PastMove[] {
  const asset = coinNamed(one.coin, coins);
  if (asset === null) return [];
  const [id, amount, at] = [`${COPIED}${one.id}`, abs(one.amount), new Date(one.atMs)];
  const feeAsset = one.fee === ZERO ? null : coinNamed(one.feeCoin, coins);
  const cost = feeAsset === null ? {} : { accountFee: one.fee };
  if (one.what === 'vault' || one.what === 'sub_account' || one.what === 'staking')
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
