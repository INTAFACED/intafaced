import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { SCALE, type Amount } from '@intafaced/money-math';

/**
 * The past replayed on an account: its positions, untouched, from each past day on, with every market moving as it really did.
 * A run ends when forced closes have taken a tenth of the money. It says nothing about what comes.
 */
export const HORIZON_DAYS = 90;
export const FEWEST_DAYS = 60;
/** With fewer runs than this still followed, a day says nothing any more. */
const FEWEST_RUNS = 15;
const PART_LOST = 10n;
const PART_LEFT_OUT = 10n;

export interface ReplayHeld {
  readonly symbol: string;
  /** Below zero for a short. */
  readonly size: Amount;
  readonly mark: Amount;
  /** What stands behind it alone, with its result so far. Null when it stands on the shared money. */
  readonly own: Amount | null;
  readonly stops: readonly { readonly price: Amount; readonly size: Amount }[];
  readonly tiers: readonly DeductedMarginTier[];
}

export interface ReplayAccount {
  /** The money that every position without money of its own stands on, with their results so far. */
  readonly shared: Amount;
  readonly held: readonly ReplayHeld[];
}

/** Whole days, oldest first and without a gap. Every market's last day is the same one. */
export interface PastDays {
  readonly high: readonly Amount[];
  readonly low: readonly Amount[];
  readonly close: readonly Amount[];
}

export interface ReplayAsk {
  readonly account: ReplayAccount;
  /** All the money of the account as it stands, before any order: a tenth of it is what ends a run. */
  readonly money: Amount;
  readonly days: ReadonlyMap<string, PastDays>;
}

export type Lasts =
  | { readonly is: 'nothing_held' }
  | { readonly is: 'too_few_days' }
  | { readonly is: 'day'; readonly days: number }
  /** Fewer than half of the runs had ended by this day. */
  | { readonly is: 'over'; readonly days: number };

export interface Replayed {
  readonly lasts: Lasts;
  /** Markets with too few days of prices. */
  readonly leftOut: readonly string[];
  readonly starts: number;
}

const size = (x: Amount): Amount => (x < 0n ? -x : x);
const times = (a: Amount, b: Amount): Amount => (a * b) / SCALE;

interface Open {
  readonly held: ReplayHeld;
  readonly long: boolean;
  /** The market's days, or null for one that is left out: it stays where it is. */
  readonly past: PastDays | null;
  readonly stops: readonly { readonly price: Amount; readonly size: Amount }[];
  readonly forcedAt: Amount | null;
  /** The highest rate of its tiers: what must stay behind it is never more than this share of its value. */
  readonly mostRate: Amount;
}

/** Inside a run every price is one of the market's old prices, so that a day is only looked at and never worked out. */
interface Run extends Open {
  /** The old price that stands for today's. */
  readonly first: Amount;
  readonly stopsAt: readonly Amount[];
  readonly forcedFrom: Amount | null;
  open: Amount;
  own: Amount;
  nextStop: number;
}

export const moneyOf = (account: ReplayAccount): Amount => account.held.reduce((sum, h) => sum + (h.own ?? 0n), account.shared);

function openOf(held: ReplayHeld, past: PastDays | undefined): Open {
  const long = held.size > 0n;
  const cash = held.own === null ? 0n : held.own - times(held.size, held.mark);
  const forcedAt = held.own === null ? null : liquidationPriceOf({ tiers: held.tiers, size: held.size, cash, step: 1n });
  return {
    held,
    long,
    past: past ?? null,
    stops: [...held.stops].sort((a, b) => (a.price === b.price ? 0 : a.price > b.price === long ? -1 : 1)),
    forcedAt: forcedAt === 0n ? null : forcedAt,
    mostRate: held.tiers.reduce((most, t) => (t.maintenanceRate > most ? t.maintenanceRate : most), 0n),
  };
}

function runFrom(o: Open, start: number): Run {
  const { mark } = o.held;
  const first = o.past?.close[start] ?? mark;
  const old = (price: Amount): Amount => (price * first) / mark;
  return {
    ...o,
    first,
    stopsAt: o.stops.map((stop) => old(stop.price)),
    forcedFrom: o.forcedAt === null ? null : old(o.forcedAt),
    open: size(o.held.size),
    own: o.held.own ?? 0n,
    nextStop: 0,
  };
}

const reached = (r: Run, to: Amount, price: Amount): boolean => (r.long ? to <= price : to >= price);
const gained = (r: Run, amount: Amount, at: Amount): Amount => times(amount, r.long ? at - r.held.mark : r.held.mark - at);
/** A tenth of a millionth of a dollar, far above what rounding can take off the bound below. */
const SLACK = SCALE * 10n ** 11n;

/**
 * The least that can be left above what must stay behind the shared positions, as one sum of old prices. While it is
 * above zero nothing is near a forced close, and only a day on which it isn't is worked out with the margin tiers.
 */
function boundOf(runs: readonly Run[], shared: Amount): (at: (r: Run) => Amount) => boolean {
  let fixed = shared;
  const moves: { readonly r: Run; readonly per: Amount }[] = [];
  for (const r of runs) {
    if (r.open === 0n) continue;
    const { mark } = r.held;
    fixed += r.long ? -times(r.open, mark) : times(r.open, mark);
    const share = r.long ? SCALE - r.mostRate : -(SCALE + r.mostRate);
    moves.push({ r, per: (times(r.open, share) * mark) / r.first });
  }
  const least = SLACK - fixed * SCALE;
  return (at) => {
    let sum = 0n;
    for (const { r, per } of moves) sum += per * at(r);
    return sum > least;
  };
}

/** The day of the run on which forced closes had taken a tenth of the money, or null when it was still standing at its end. */
function endOf(account: ReplayAccount, open: readonly Open[], money: Amount, start: number, steps: number): number | null {
  let { shared } = account;
  let taken = 0n;
  const runs = open.map((o) => runFrom(o, start));
  const onShared = runs.filter((r) => r.held.own === null);
  const alone = runs.filter((r) => r.held.own !== null && r.past !== null);
  const sharedIsForced = (at: (r: Run) => Amount): boolean => {
    let left = shared;
    let must = 0n;
    for (const r of onShared) {
      if (r.open === 0n) continue;
      const price = (r.held.mark * at(r)) / r.first;
      left += gained(r, r.open, price);
      must += maintenanceMarginOf(r.held.tiers, times(r.open, price));
    }
    return left < must;
  };
  let isSafe = boundOf(onShared, shared);
  /** Shared money whose positions are closed by force counts as lost whole. */
  const loseShared = (): boolean => {
    if (shared > 0n) taken += shared;
    shared = 0n;
    for (const r of onShared) r.open = 0n;
    isSafe = () => true;
    return taken * PART_LOST >= money;
  };

  for (let k = 1; k <= steps; k += 1) {
    // All markets go to their lows together and then to their highs, because that is how they mostly move.
    for (const way of ['low', 'high'] as const) {
      const to = (r: Run): Amount => (r.past === null ? r.first : r.past[way][start + k]!);
      const from = (r: Run): Amount => (r.past === null ? r.first : r.past.close[start + k - 1]!);
      for (const r of alone) {
        const against = to(r);
        for (; r.open > 0n && r.nextStop < r.stops.length; r.nextStop += 1) {
          const at = r.stopsAt[r.nextStop]!;
          if (!reached(r, against, at) || (r.forcedFrom !== null && reached(r, at, r.forcedFrom))) break;
          const stop = r.stops[r.nextStop]!;
          const closes = stop.size < r.open ? stop.size : r.open;
          const share = (r.own * closes) / r.open;
          const back = share + gained(r, closes, stop.price);
          if (back > 0n) shared += back;
          isSafe = boundOf(onShared, shared);
          r.own -= share;
          r.open -= closes;
        }
        if (r.open === 0n || r.forcedFrom === null || !reached(r, against, r.forcedFrom)) continue;
        if (r.own > 0n) taken += r.own;
        r.open = 0n;
        if (taken * PART_LOST >= money) return k;
      }
      const stopping: { readonly r: Run; readonly price: Amount; readonly size: Amount; readonly along: Amount }[] = [];
      for (const r of onShared) {
        if (r.open === 0n || r.past === null || r.nextStop === r.stops.length) continue;
        const end = to(r);
        for (; r.nextStop < r.stops.length; r.nextStop += 1) {
          const at = r.stopsAt[r.nextStop]!;
          if (!reached(r, end, at)) break;
          const along = reached(r, from(r), at) ? 0n : (size(from(r) - at) * SCALE) / size(from(r) - end);
          const { price, size: covers } = r.stops[r.nextStop]!;
          stopping.push({ r, price, size: covers, along });
        }
      }
      stopping.sort((a, b) => (a.along === b.along ? 0 : a.along < b.along ? -1 : 1));
      for (const stop of stopping) {
        const onTheWay = (r: Run): Amount => from(r) + times(to(r) - from(r), stop.along);
        if (!isSafe(onTheWay) && sharedIsForced(onTheWay)) {
          if (loseShared()) return k;
          break;
        }
        const closes = stop.size < stop.r.open ? stop.size : stop.r.open;
        shared += gained(stop.r, closes, stop.price);
        stop.r.open -= closes;
        isSafe = boundOf(onShared, shared);
      }
      if (!isSafe(to) && sharedIsForced(to) && loseShared()) return k;
    }
    const close = (r: Run): Amount => (r.past === null ? r.first : r.past.close[start + k]!);
    if (!isSafe(close) && sharedIsForced(close) && loseShared()) return k;
  }
  return null;
}

/** A run that began lately counts for as long as it could be followed (Kaplan and Meier). */
function halfEnded(runs: readonly { readonly end: number | null; readonly followed: number }[]): Lasts {
  let standing = 1;
  let day = 1;
  for (; day <= HORIZON_DAYS; day += 1) {
    const watched = runs.filter((r) => r.followed >= day && (r.end === null || r.end >= day));
    if (watched.length < FEWEST_RUNS) break;
    standing *= 1 - watched.filter((r) => r.end === day).length / watched.length;
    if (standing <= 0.5 + 1e-9) return { is: 'day', days: day };
  }
  return { is: 'over', days: day - 1 };
}

export function replay({ account, money, days }: ReplayAsk): Replayed {
  const held = account.held.filter((h) => h.size !== 0n);
  const pastOf = (h: ReplayHeld): PastDays | undefined => {
    const past = days.get(h.symbol);
    return past && past.close.length >= FEWEST_DAYS ? past : undefined;
  };
  const worth = (list: readonly ReplayHeld[]): Amount => list.reduce((sum, h) => sum + times(size(h.size), h.mark), 0n);
  const missing = held.filter((h) => pastOf(h) === undefined);
  const leftOut = missing.map((h) => h.symbol);
  if (held.length === 0) return { lasts: { is: 'nothing_held' }, leftOut, starts: 0 };
  if (missing.length === held.length || worth(missing) * PART_LEFT_OUT > worth(held))
    return { lasts: { is: 'too_few_days' }, leftOut, starts: 0 };
  const pasts = held.flatMap((h) => pastOf(h) ?? []);
  const length = Math.min(...pasts.map((p) => p.close.length));
  const newest = (past: PastDays): PastDays => ({
    high: past.high.slice(-length),
    low: past.low.slice(-length),
    close: past.close.slice(-length),
  });
  const open = held.map((h) => {
    const past = pastOf(h);
    return openOf(h, past && newest(past));
  });
  const runs = Array.from({ length: length - 1 }, (_, start) => {
    const followed = Math.min(HORIZON_DAYS, length - 1 - start);
    return { followed, end: endOf(account, open, money, start, followed) };
  });
  return { lasts: halfEnded(runs), leftOut, starts: runs.length };
}

export interface ReplayOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly reduceOnly: boolean;
  readonly mark: Amount;
  readonly tiers: readonly DeductedMarginTier[];
  readonly marginMode: 'cross' | 'isolated';
  readonly leverageBps: number;
  /** A stop for what it opens. Without one the answer is that of the account while nobody watches the order. */
  readonly stop?: Amount;
}

/** The account once the whole order is filled at the price of now. Its fees and its target are left out, and its stop unless it is named. */
export function withOrder(account: ReplayAccount, order: ReplayOrder): ReplayAccount {
  const before = account.held.find((h) => h.symbol === order.symbol);
  const was = before?.size ?? 0n;
  const buys = order.side === 'buy';
  const opposes = was !== 0n && was > 0n !== buys;
  const closes = opposes ? (order.amount < size(was) ? order.amount : size(was)) : 0n;
  const opens = order.reduceOnly ? 0n : order.amount - closes;
  const left = size(was) - closes;
  const mark = before?.mark ?? order.mark;
  let { shared } = account;
  let own = before?.own ?? null;
  if (before && own !== null && closes > 0n) {
    const kept = (own * left) / size(was);
    shared += own - kept;
    own = kept;
  }
  if (opens > 0n) {
    const alone = left > 0n ? own !== null : order.marginMode === 'isolated';
    const posts = alone ? (times(opens, mark) * 10_000n + BigInt(order.leverageBps) - 1n) / BigInt(order.leverageBps) : 0n;
    own = alone ? (left > 0n ? (own ?? 0n) : 0n) + posts : null;
    shared -= posts;
  }
  const others = account.held.filter((h) => h !== before);
  const now = opens + left;
  if (now === 0n) return { shared, held: others };
  const long = left > 0n ? was > 0n : buys;
  const { stop } = order;
  // one that the price has passed already protects nothing
  const guards = stop !== undefined && stop > 0n && opens > 0n && (long ? stop < mark : stop > mark);
  const stops = [...(left > 0n && before ? before.stops : []), ...(guards ? [{ price: stop, size: opens }] : [])];
  return { shared, held: [...others, { symbol: order.symbol, size: long ? now : -now, mark, own, stops, tiers: order.tiers }] };
}
