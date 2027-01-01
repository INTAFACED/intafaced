import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { add, compare, dec, ratio, SCALE, str, sub, sumOf, times, ZERO, type Scaled } from '../../data/decimal';
import { endOf, restingExits } from '../../features/trade/screen/futures/exit-figures';
import { isOwnExit, openedOnTheWay, wholeOnTheWay, type PathResult } from '../../features/trade/screen/futures/pointed-path';
import type { ServerStop } from '../../features/trade/risk/hurt';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { metFirst } from './orders/guards';
import { coverOfStops } from '@intafaced/venue-contracts';
import { sameTrail, trailOf } from './orders/trail';
import { leaves, type SoFar } from './orders/so-far';
import type { Book, Dec, Exit, Level, MarketId, Position, Time, WhatIf } from '../plug';

const DAY_MS = 86_400_000;

/** The sizes a screen may ask about, in the quote currency. */
const SIZES = ['1000', '5000', '10000', '25000', '50000', '100000', '250000', '500000', '1000000'] as const;
const IN_BPS = dec('10000')!;
const HALF = dec('0.5')!;

/** How much worse than the best price a whole order of `size` fills, in basis points. Null where the book we see ends before it. */
function costOf(levels: readonly Level[], size: Dec): Dec | null {
  const best = dec(levels[0]?.price);
  let left = dec(size)!;
  if (best === null || best <= ZERO) return null;
  let got = ZERO;
  for (const one of levels) {
    const price = dec(one.price);
    const amount = dec(one.size);
    if (price === null || amount === null || price <= ZERO) return null;
    const here = times(price, amount);
    if (compare(here, left) >= 0) {
      const last = ratio(left, price);
      const all = last === null ? null : add(got, last);
      const paid = all === null ? null : ratio(dec(size)!, all);
      const off = paid === null ? null : ratio(sub(paid, best), best);
      return off === null ? null : str(times(off < ZERO ? -off : off, IN_BPS));
    }
    got = add(got, amount);
    left = sub(left, here);
  }
  return null;
}

/** What buying and selling each size costs in this book. Only for whole books: joined levels no longer say what lies where. */
export function slippageBps(book: Pick<Book, 'bids' | 'asks'>): NonNullable<Book['slippageBps']> {
  return Object.fromEntries(SIZES.map((size) => [size, { buy: costOf(book.asks, size), sell: costOf(book.bids, size) }]));
}

/** Joins the levels that fall in one step: bids go down to it and asks up, so no level looks better than it is. */
function grouped(levels: readonly Level[], step: Dec, side: 'bids' | 'asks'): Level[] {
  const size = dec(step);
  if (size === null || size <= ZERO) return [...levels];
  const joined = new Map<bigint, bigint>();
  for (const one of levels) {
    const price = dec(one.price);
    const amount = dec(one.size);
    if (price === null || amount === null) continue;
    const down = (price / size) * size;
    const at = side === 'asks' && down !== price ? down + size : down;
    joined.set(at, (joined.get(at) ?? ZERO) + amount);
  }
  return [...joined]
    .sort(([a], [b]) => (side === 'asks' ? compare(a, b) : compare(b, a)))
    .map(([price, amount]) => ({ price: str(price), size: str(amount) }));
}

/**
 * How many leading figures of a price the exchange keeps when it joins its levels in steps no wider than this one: at 46,000 a step of
 * 10 is four figures. Null: its own levels are that fine already. It joins at two figures at most.
 */
export function figuresAt(price: Dec | undefined, step: Dec): '2' | '3' | '4' | null {
  const [near, size] = [dec(price), dec(step)];
  if (near === null || size === null || near <= ZERO || size <= ZERO) return null;
  const figures = String(near).length - String(size).length + 1;
  if (figures > 4) return null;
  return figures === 4 ? '4' : figures === 3 ? '3' : '2';
}

/** The live levels in this step, and behind the last of them what the exchange's own wide book says still rests. */
export function joined(near: readonly Level[], far: readonly Level[], step: Dec, side: 'bids' | 'asks'): Level[] {
  const close = grouped(near, step, side);
  const behind = grouped(far, step, side);
  const edge = close.at(-1);
  if (!edge) return behind;
  const at = dec(edge.price)!;
  // The live book can end in the middle of its last step: whichever saw more there is right.
  const same = behind.find((one) => dec(one.price) === at);
  const last = same && compare(dec(same.size)!, dec(edge.size)!) > 0 ? same : edge;
  return [...close.slice(0, -1), last, ...behind.filter((one) => (side === 'bids' ? dec(one.price)! < at : dec(one.price)! > at))];
}

/** The highest and lowest price of the last 24 hours. Null while the candles don't reach back that far. */
export function dayRange(rows: readonly VenueCandle[], everyMs: number, now: Time): { high: Dec; low: Dec } | null {
  const from = now - DAY_MS;
  const first = rows[0];
  if (!first || Date.parse(first.openAt) > from) return null;
  let [high, low]: [bigint | null, bigint | null] = [null, null];
  for (const one of rows) {
    if (Date.parse(one.openAt) + everyMs <= from) continue;
    const [top, bottom] = [dec(one.highPrice), dec(one.lowPrice)];
    if (top === null || bottom === null) return null;
    if (high === null || top > high) high = top;
    if (low === null || bottom < low) low = bottom;
  }
  return high === null || low === null ? null : { high: str(high), low: str(low) };
}

type Ends = WhatIf['positions'][number]['ends'];
interface Stands {
  readonly price: Dec;
  readonly profit: bigint;
  readonly ends: Ends;
  /** Not all of it leaves, or stands, at that one price. */
  readonly parted: boolean;
}
/** What the fills on the way cost. `profit` above is the move of the price alone. */
interface Costs {
  /** The fees of every order that filled. Null: one did, and its fee isn't known. */
  readonly paid: Scaled | null;
  /** How much no order closed: still open there, or closed by force. */
  readonly stays: Scaled;
}
/** What an order pays in a market, in basis points: at once, and when it rested in the book. Null: not known. */
export interface Rates {
  readonly close: Scaled | null;
  readonly resting: Scaled | null;
}
export type Standing = Pick<Position, 'side' | 'size' | 'entry' | 'liquidation' | 'guards'> & {
  readonly [role in 'stop' | 'target']: Pick<Exit, 'trigger' | 'covers'> | null;
};
/**
 * A position when the market reaches this price. What comes first on the way there ends it, and what it made stops at that level.
 * A stop or a target for a part closes that part and no more. One that our server holds ends nothing here: nobody can count on it in a fast move.
 */
export function standsAt(one: Standing, asked: Dec): Stands;
export function standsAt(one: Standing, asked: Dec, bps: Scaled | null): Stands & Costs;
export function standsAt(one: Standing, asked: Dec, bps?: Scaled | null): Stands & Partial<Costs> {
  const long = one.side === 'long';
  const at = dec(asked) ?? ZERO;
  const size = dec(one.size) ?? ZERO;
  const entry = dec(one.entry) ?? ZERO;
  const passed = (level: Dec | null | undefined, ends: Ends, falls: boolean, closes: bigint) => {
    const there = dec(level);
    const down = falls === long;
    return there !== null && (down ? at <= there : at >= there) ? [{ there, ends, closes, met: down ? -there : there }] : [];
  };
  const part = (exit: Pick<Exit, 'covers'> | null) => (exit?.covers === undefined ? size : times(size, dec(exit.covers) ?? ZERO));
  const exits = one.guards
    ? one.guards.flatMap((x) =>
        x.state === 'armed' && x.rests !== 'ours' ? passed(x.trigger, x.kind, x.kind === 'stop', dec(x.covers) ?? ZERO) : [],
      )
    : [...passed(one.stop?.trigger, 'stop', true, part(one.stop)), ...passed(one.target?.trigger, 'target', false, part(one.target))];
  // on the way down the highest comes first, on the way up the lowest
  const met = [...exits, ...passed(one.liquidation, 'liquidation', true, size)].sort((a, b) => compare(a.met, b.met));
  const made = (price: bigint, closes: bigint) => times(sub(price, entry), long ? closes : -closes);
  let left = size;
  let profit = ZERO;
  let paid: Scaled | null = ZERO;
  const costs = (stays: Scaled): Partial<Costs> => (bps === undefined ? {} : { paid, stays });
  const levels = new Set<bigint>();
  for (const { there, ends, closes } of met) {
    const gone = closes < left ? closes : left;
    if (gone > ZERO) levels.add(there);
    const moved = made(there, gone);
    profit = add(profit, moved);
    // Each part by the sum that its own line in every list is made with (`exitTold`), so that the two are the same to the last digit.
    if (bps !== undefined && ends !== 'liquidation' && gone > ZERO)
      paid =
        bps === null || paid === null
          ? null
          : add(paid, sub(moved, leaves({ side: one.side, entryPrice: one.entry }, str(gone), str(there), bps)));
    left = sub(left, gone);
    if (left <= ZERO) return { price: str(there), profit, ends, parted: levels.size > 1, ...costs(ends === 'liquidation' ? gone : ZERO) };
  }
  return { price: str(at), profit: add(profit, made(at, left)), ends: null, parted: left < size, ...costs(left) };
}

const NO_FEES = { ok: true, openingFees: ZERO, closeFeeBps: ZERO, trade: null } as const;
/** Each order that fills pays its fee, and what stays open pays none yet. Null: one of the two rates isn't known. */
const ofFills = ({ close, resting }: Rates) =>
  close === null || resting === null ? null : ({ ...NO_FEES, closeFeeBps: close, restingFeeBps: resting, staysFeeBps: ZERO } as const);
const paidOf = (profit: Scaled, net: string | null | undefined): Scaled | null => {
  const after = dec(net ?? null);
  return after === null ? null : sub(profit, after);
};

/**
 * The same where other orders fill on the way: each adds to the position, or closes a part of it, at its own price. `fills`: how many do.
 * Null where none does, or where nobody can say what it would leave behind.
 */
export function standsWith(
  position: VenuePosition,
  orders: readonly VenueOrder[],
  asked: Dec,
  rates: Rates,
): (Stands & Costs & { fills: number; met: NonNullable<WhatIf['positions'][number]['met']> }) | null {
  const at = dec(asked) ?? ZERO;
  const end = position.liquidationPrice.known ? dec(position.liquidationPrice.value) : null;
  const over = end !== null && (position.side === 'long' ? at <= end : at >= end);
  const price = over ? str(end) : asked;
  const way = { position, mark: position.markPrice, to: price, orders };
  const path = wholeOnTheWay({ ...way, basis: NO_FEES });
  const fills = path.met.filter((one) => !isOwnExit(one)).length;
  const last = path.met.at(-1);
  const profit = dec(path.net);
  if (fills === 0 || !last || profit === null) return null;
  const met = metOn(path);
  const stands = dec(path.open) ?? ZERO;
  const open = stands > ZERO;
  const basis = ofFills(rates);
  const costs: Costs = {
    paid: basis && paidOf(profit, wholeOnTheWay({ ...way, basis }).net),
    stays: open ? stands : (dec(path.left?.size) ?? ZERO),
  };
  if (open || path.left) return { price, profit, ends: over && open ? 'liquidation' : null, parted: true, fills, met, ...costs };
  const ends = isOwnExit(last) ? (last.trigger?.role === 'stop_loss' ? 'stop' : 'target') : null;
  return { price: last.trigger?.price ?? last.price, profit, ends, parted: true, fills, met, ...costs };
}

const metOn = (path: PathResult): NonNullable<WhatIf['positions'][number]['met']> =>
  path.met.map((one) => ({
    what: isOwnExit(one) ? (one.trigger?.role === 'stop_loss' ? 'stop' : 'target') : one.side,
    price: one.trigger?.price ?? one.price,
  }));

/**
 * A market where no position stands but an order waits: what it makes from the price it fills at, with the stop and the target that come with it.
 * Null where nothing fills on the way. `profit` is null where nobody can say: the price isn't known, or a stop waits and not for which order.
 */
export function opensWith(
  symbol: MarketId,
  orders: readonly VenueOrder[],
  mark: Dec | null,
  asked: Dec,
  rates: Rates,
): (NonNullable<WhatIf['opened']>[number] & Costs) | null {
  if (mark === null) return { market: symbol, profit: null, met: [], ends: null, paid: null, stays: ZERO };
  const way = { symbol, mark, to: asked, orders };
  const path = openedOnTheWay({ ...way, basis: NO_FEES });
  const last = path.met.at(-1);
  if (!last) return null;
  const ends = path.left || !isOwnExit(last) ? null : last.trigger?.role === 'stop_loss' ? 'stop' : 'target';
  const [basis, profit] = [ofFills(rates), dec(path.net)];
  return {
    market: symbol,
    profit: path.net,
    met: metOn(path),
    ends,
    paid: basis && profit !== null ? paidOf(profit, openedOnTheWay({ ...way, basis }).net) : null,
    stays: dec(path.left?.size) ?? ZERO,
  };
}

/** Lets only so many run at once. Who is `first` goes before everybody who waits. */
export function queue(atOnce: number): <T>(run: () => Promise<T>, first?: boolean) => Promise<T> {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async (run, first = false) => {
    if (running < atOnce) running += 1;
    else await new Promise<void>((go) => (first ? waiting.unshift(go) : waiting.push(go)));
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      // the place goes straight to the next one
      if (next) next();
      else running -= 1;
    }
  };
}

/** What leaving costs in hundredths of a percent, and what the trade paid and closed until now. Null: not known. */
export interface Trade {
  readonly sum: SoFar | null;
  readonly bps: Scaled | null;
}

/** Why not all of a trade is protected although its stops would close all of it. Null: every part is. */
function unsureOf(position: VenuePosition, size: Scaled, stops: readonly (VenueOrder | ServerStop)[]): Exit['unsure'] | null {
  const standing = stops.map((one) => ({
    trigger: dec(one.trigger?.price) ?? ZERO,
    size: dec(one.remaining) ?? ZERO,
    limit: /limit/i.test(one.type),
    ours: 'ours' in one,
  }));
  const { kind, weak } = coverOfStops({ side: position.side, size, end: endOf(position) }, standing);
  if (kind === 'whole') return null;
  return weak.some(({ worth }) => worth === 'server') ? 'server' : weak.some(({ worth }) => worth === 'limit') ? 'limit' : 'end';
}

/**
 * The stop or the target a position shows: the one the price meets first, with what all of them make, each for what it closes and none
 * after a liquidation. The whole trade has a figure only when they close all of it.
 */
export function exitTold(
  position: VenuePosition,
  orders: readonly VenueOrder[],
  role: 'stop_loss' | 'take_profit',
  { sum, bps }: Trade,
  /** The stops that wait on our server (`serverStops`). */
  ours: readonly ServerStop[] = [],
): Exit | null {
  const all: readonly (VenueOrder | ServerStop)[] = [...restingExits(position, orders, role), ...(role === 'stop_loss' ? ours : [])];
  const kind = role === 'stop_loss' ? 'stop' : 'target';
  const end = position.liquidationPrice.known ? position.liquidationPrice.value : null;
  const { parts, bare } = metFirst(position, all, kind, end);
  // One that comes too late is still there: it is shown, and closes nothing.
  const first = parts[0] ?? metFirst(position, all, kind, null).parts[0];
  if (!first) return null;
  // Said of all of them, so only where they all follow alike.
  const follows = trailOf(first.order);
  const trail = follows && parts.every((one) => sameTrail(trailOf(one.order), follows)) ? follows : null;
  const size = dec(position.size) ?? ZERO;
  const unsure = role === 'stop_loss' && bare <= ZERO ? unsureOf(position, size, all) : null;
  const entry = dec(position.entryPrice) ?? ZERO;
  const makes = bare > ZERO || bps === null ? null : sumOf(parts.map((one) => leaves(position, one.size, one.at, bps)));
  const mark = dec(position.markPrice);
  const made =
    mark === null ? null : sumOf(parts.map((one) => times(position.side === 'long' ? sub(mark, entry) : sub(entry, mark), dec(one.size)!)));
  const moved = sumOf(parts.map((one) => times(sub(dec(one.at)!, entry), dec(one.size)!)));
  return {
    orderId: first.order.venueClientOrderId ?? first.order.venueOrderId ?? '',
    trigger: first.at,
    ...(trail ? { trail } : {}),
    result: makes === null || !sum ? null : str(add(dec(sum.net)!, makes)),
    open: str(position.side === 'long' ? moved : -moved),
    ...(makes !== null && sum?.parted ? { rest: str(makes) } : {}),
    ...(makes !== null && made !== null ? { ahead: str(sub(makes, made)) } : {}),
    ...(unsure ? { unsure } : {}),
    // rounded down: never said to cover more than it does
    ...(bare > ZERO ? { covers: str((sub(size, bare) * SCALE) / size), bare: str(bare) } : {}),
  };
}

/**
 * External: the exchange publishes a mark for futures only. A coin costs what it was last traded at, held between what is bid and asked for it this
 * moment, because in a quiet market the last trade can be old. Null: nobody can say.
 */
export function coinPrice({ last, bid, ask }: { last?: Dec | null; bid?: Dec | null; ask?: Dec | null }): Dec | null {
  const [was, low, high] = [dec(last), dec(bid), dec(ask)];
  if (was === null) return low === null || high === null ? null : str(times(add(low, high), HALF));
  if (low !== null && was < low) return str(low);
  return str(high !== null && was > high ? high : was);
}
/**
 * What a price did in the last day, from where it stood a day ago to the very price it is said beside. The exchange's own percentage comes six times as
 * seldom as the price: with it the day would begin somewhere else after every price. That stands only where the start isn't known.
 */
export function dayMove(row: { open?: Dec | null | undefined; changePct?: Dec | null | undefined } | undefined, now: Dec): Dec | null {
  const [from, to] = [dec(row?.open), dec(now)];
  const move = from === null || to === null || from <= ZERO ? null : ratio(sub(to, from), from);
  return move === null ? (row?.changePct ?? null) : str(move);
}
