/**
 * What a person had at earlier moments, and what changed it. No service keeps that for all their places together, so it is worked out:
 * from what they have now back through every move, with the exchange's own record of what trading made and the price of each coin then.
 * It counts only as far back as every one of those is known, and only if the moves explain what the trading account holds.
 */
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import { add, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Change, Dec, Point, Time } from '../../plug';
import type { Leg, Moved } from './moved';

/** What trading futures made, fees and funding included, from a moment until the last one the exchange recorded. */
export interface Made {
  readonly at: Time;
  readonly until: Scaled;
}
export interface PastIn {
  readonly now: Time;
  /** Everything that counts now: coins with a price, by the place they lie in. */
  readonly has: readonly Leg[];
  /** What everything is worth now. */
  readonly worth: Scaled;
  readonly made: readonly Made[];
  readonly moved: readonly Moved[];
  /** Everything the exchange listed since the beginning explains the dollars in the trading account, but for this. Null: it doesn't. */
  readonly drift: Scaled | null;
  /** The first moment from which each part is known, with what to say about the time before it. */
  readonly known: readonly { readonly from: Time; readonly words: string }[];
  /** What a coin was worth then. Dollars are never asked. */
  readonly price: (asset: string, at: Time) => Scaled | null;
  /** The same for a coin that moved, from the source every list of moves uses: then a deposit has one worth everywhere. */
  readonly paid?: PastIn['price'];
  /** Only the places named here. The whole of `has` and `worth` lies in them. */
  readonly only?: readonly Leg['where'][];
  readonly notes?: readonly string[];
}
export interface Parts {
  readonly deposits: Scaled;
  readonly withdrawals: Scaled;
  /** To and from sub-accounts and vaults, which nothing here counts. */
  readonly apart: Scaled;
  readonly trading: Scaled;
  readonly funding: Scaled;
  readonly fees: Scaled;
}
/** What everything was worth at a moment, and what each part brought from then until now. */
export interface Moment extends Parts {
  readonly t: Time;
  readonly worth: Scaled;
}
export interface Past {
  /** Oldest first. The last one is now. */
  readonly moments: readonly Moment[];
  readonly note: string | null;
  /** Why nothing is known of the time before the first moment. Null: they had nothing here before it. */
  readonly stopped: string | null;
  /** Some prices are still being read: then moments are missing that will come. */
  readonly waiting?: boolean;
}
const SMALL = dec('1')!;
const NOTHING: Parts = { deposits: ZERO, withdrawals: ZERO, apart: ZERO, trading: ZERO, funding: ZERO, fees: ZERO };

export const isDollar = (asset: string) => PAR_ASSETS.has(asset);
/** What an amount of a coin was worth at a moment. Null: its price then isn't known. */
export function worthAt(leg: Pick<Leg, 'asset' | 'amount'>, at: Time, price: PastIn['price']): Scaled | null {
  if (leg.amount === ZERO || isDollar(leg.asset)) return leg.amount;
  const each = price(leg.asset, at);
  return each === null ? null : times(leg.amount, each);
}

/** The futures result between any two moments, from several of the exchange's records. A finer one wins where both have a moment. */
export function madeOf(records: readonly (readonly { readonly at: string; readonly value: Dec }[])[]): Made[] {
  const by = new Map<Time, Scaled>();
  for (const one of records) {
    const last = dec(one.at(-1)?.value);
    if (last === null) continue;
    for (const { at, value } of one) {
      const then = dec(value);
      if (then !== null) by.set(Date.parse(at), sub(last, then));
    }
  }
  return [...by].map(([at, until]) => ({ at, until })).sort((a, b) => a.at - b.at);
}

/** What one move was worth in dollars, by what it was. Null where a price of that moment isn't known. */
export function partsOf(one: Moved, price: PastIn['price'], only?: PastIn['only']): Parts | null {
  const worth = (leg: Leg) => worthAt(leg, one.at, (asset, at) => (asset === one.each?.asset ? one.each.price : price(asset, at)));
  const here = only ? one.legs.filter((leg) => only.includes(leg.where)) : one.legs;
  const fee = one.fee && (!only || only.includes(one.fee.where)) ? worth(one.fee) : ZERO;
  if (fee === null) return null;
  const parts = { ...NOTHING, trading: one.closed, funding: one.funding, fees: -fee };
  if (one.kind === 'spot' || one.kind === 'perp' || one.kind === 'funding' || one.kind === 'swap') return parts;
  let put = fee;
  for (const leg of here) {
    const value = worth(leg);
    if (value === null) return null;
    put = add(put, value);
  }
  if (one.kind === 'apart') return { ...parts, apart: put };
  return put >= ZERO ? { ...parts, deposits: put } : { ...parts, withdrawals: put };
}

/** The first moments have to be ones the exchange recorded: only there is it known what the open trades had made. */
export function pastOf(all: PastIn): Past | { readonly why: string } {
  if (all.drift === null) return { why: 'The exchange’s list of moves doesn’t explain your balance, so what changed it isn’t known.' };
  const { drift } = all;
  const amounts = new Map<string, Scaled>();
  const put = (leg: Leg, way: 1n | -1n) => amounts.set(leg.asset, (amounts.get(leg.asset) ?? ZERO) + way * leg.amount);
  for (const one of all.has) put(one, 1n);

  const now: Moment = { ...NOTHING, t: all.now, worth: all.worth };
  const moments: Moment[] = [now];
  const rows = [...all.moved].sort((a, b) => b.at - a.at);
  const from = Math.max(-Infinity, ...all.known.map((one) => one.from));
  let [next, since, futures]: [number, Parts, Scaled] = [0, NOTHING, ZERO];
  let stopped: string | null = null;
  for (const { at, until } of [...all.made].reverse()) {
    // the exchange ends its record with this very moment, which `now` already is
    if (at > all.now - 30_000) continue;
    if (at < from) {
      stopped = all.known.find((one) => one.from === from)?.words ?? null;
      break;
    }
    for (; next < rows.length && rows[next]!.at > at && stopped === null; next++) {
      const one = rows[next]!;
      const parts = partsOf(one, all.paid ?? all.price, all.only);
      if (parts === null) {
        stopped = `What ${one.asset} was worth when it moved isn’t known.`;
        break;
      }
      for (const leg of one.legs) if (!all.only || all.only.includes(leg.where)) put(leg, -1n);
      if (one.kind === 'perp') futures = sub(futures, parts.fees);
      since = {
        deposits: add(since.deposits, parts.deposits),
        withdrawals: add(since.withdrawals, parts.withdrawals),
        apart: add(since.apart, parts.apart),
        // closed trades are in the exchange's own record already, with what the open ones made
        trading: ZERO,
        funding: add(since.funding, parts.funding),
        fees: add(since.fees, parts.fees),
      };
    }
    if (stopped !== null) break;
    const result = add(until, drift);
    let worth = sub(ZERO, result);
    for (const [asset, amount] of amounts) {
      const value = worthAt({ asset, amount }, at, all.price);
      if (value === null) {
        stopped = `What ${asset} was worth before then isn’t known.`;
        break;
      }
      // a network's own fee is in no list, so a coin that paid some can come out a little under nothing
      if (value < ZERO && !isDollar(asset)) {
        if (value > -SMALL) continue;
        stopped = `Some ${asset} came in a way no list shows.`;
        break;
      }
      worth = add(worth, value);
    }
    if (stopped !== null) break;
    moments.push({ ...since, trading: add(sub(result, since.funding), futures), t: at, worth });
  }
  if (moments.length === 1 && stopped !== null) return { why: stopped };
  return { moments: moments.reverse(), note: all.notes?.length ? all.notes.join(' ') : null, stopped };
}

const LONG = { '1D': 1, '1W': 7, '1M': 30, '3M': 91, '1Y': 365, ALL: Infinity } as const;
/** The moments of a range: from the last one recorded before it, or the first of all, until now. */
export function within(past: Past, range: keyof typeof LONG): readonly Moment[] {
  const start = (past.moments.at(-1)?.t ?? 0) - LONG[range] * 86_400_000;
  const first = past.moments.findLastIndex((one) => one.t <= start);
  return past.moments.slice(Math.max(0, first));
}

const MINUTE = 60_000;
/** Further apart than this, nobody knows what happened in between. */
export const HOLE = {
  '1D': 65 * MINUTE,
  '1W': 270 * MINUTE,
  '1M': 270 * MINUTE,
  '3M': 1_800 * MINUTE,
  '1Y': 1_800 * MINUTE,
  ALL: 1_800 * MINUTE,
};
/** Marks the way over a hole. */
export const holed = (points: readonly Point[], hole: number): readonly Point[] =>
  points.map((one, i) => (i > 0 && one.t - points[i - 1]!.t > hole ? { ...one, gap: true as const } : one));
/**
 * Why the time in which a range begins isn't known: a sum from another moment would be called "today" and be another day's. Null: it is known, or
 * they had nothing here yet.
 */
export function unread(past: Past, range: keyof typeof LONG): string | null {
  const [first, now] = [within(past, range)[0], past.moments.at(-1)];
  if (!first || !now) return null;
  const from = now.t - LONG[range] * 86_400_000;
  if (first.t > from + HOLE[range]) return past.stopped;
  return first.t < from - HOLE[range] ? 'Some prices of that time are missing.' : null;
}

/** What changed between two moments. What nothing else explains is what the coins did by their price, so the parts always add up. */
export function changeOf(a: Moment, b: Moment, note: string | null = null): Change {
  const part = (of: keyof Parts) => sub(a[of], b[of]);
  const rest = sumOf([part('deposits'), part('withdrawals'), part('apart'), part('trading'), part('funding'), part('fees')]);
  return {
    from: str(a.worth),
    to: str(b.worth),
    deposits: str(part('deposits')),
    withdrawals: str(part('withdrawals')),
    ...(part('apart') === ZERO ? {} : { apart: str(part('apart')) }),
    trading: str(part('trading')),
    coins: str(sub(sub(b.worth, a.worth), rest)),
    funding: str(part('funding')),
    fees: str(part('fees')),
    ...(note === null ? {} : { note }),
  };
}

/**
 * What nothing explains of the dollars in the trading account, counted from a moment when they were known: what the open trades made
 * since the exchange's last record. Null when it is more than a price can do in that time: then a move is missing from the lists.
 */
export function driftOf(
  dollars: Scaled,
  start: { readonly at: Time; readonly worth: Scaled; readonly made: Scaled },
  moved: readonly Moved[],
  open: Scaled,
): Scaled | null {
  const own = moved.flatMap((one) => (one.at > start.at ? one.legs : []));
  const listed = sumOf(own.filter((leg) => leg.where === 'trading' && isDollar(leg.asset)).map((leg) => leg.amount));
  const left = sub(dollars, sumOf([start.worth, start.made, listed]));
  const most = add(SMALL, times(open, dec('0.005')!));
  return (left < ZERO ? -left : left) <= most ? left : null;
}
