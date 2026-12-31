import { abs, add, min, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { RealFill, RealLines, RealPastOrder } from '@intafaced/address-reader';
import { symbolOf } from '../market.js';
import type { ReplayInitialOrder } from './types.js';

export interface OrdersThen {
  readonly orders: readonly ReplayInitialOrder[];
  /** They stood in these markets, and what they were for can't be told. */
  readonly leftOut: number;
  /** Others stood in markets without an open trade. */
  readonly elsewhere: boolean;
  /** False: the exchange's list begins after that minute, so what ended before it begins is missing. */
  readonly whole: boolean;
}

/**
 * The stops, targets and limit orders of a real account that stood at one minute, from what stands now and from how each of the others ended.
 * Whatever stood then either still stands or ended since, so nothing is missing once the list of past orders reaches back to that minute.
 * `positions`: what was held then in each market of the replay, below zero for a short. `tradesFromMs`: from here on `fills` holds every trade.
 */
export function ordersStandingAt(args: {
  readonly standing: readonly RealPastOrder[];
  readonly past: RealLines<RealPastOrder>;
  readonly fills: readonly RealFill[];
  readonly tradesFromMs: number;
  readonly positions: ReadonlyMap<string, Amount>;
  readonly startMs: number;
}): OrdersThen {
  const { standing, past, fills, tradesFromMs, positions, startMs } = args;
  const known = new Map(past.lines.map((o) => [o.id, o]));
  const now = new Set(standing.map((o) => o.id));
  for (const o of standing) {
    const told = known.get(o.id);
    // The list of past orders keeps the trigger and the time it was placed of one that was reached since, and the entry of one whose entry filled since.
    known.set(o.id, told ? { ...told, size: o.size, endedAtMs: null, behind: o.behind ?? told.behind } : o);
  }
  const stood = (o: RealPastOrder): boolean => o.placedAtMs < startMs && (o.endedAtMs === null || o.endedAtMs >= startMs);
  const reached = (o: RealPastOrder): boolean => o.firedAtMs !== null && o.firedAtMs < startMs;

  /** What was left of an order in the book at that minute. Null: it can't be told. */
  const leftThen = (o: RealPastOrder, held: Amount): Amount | null => {
    const trades = fills.filter((f) => f.coin === o.coin && f.orderId === o.id);
    const sum = (some: readonly RealFill[]): Amount => some.reduce((all, f) => add(all, f.size), ZERO);
    const left = add(o.size, sum(trades.filter((f) => f.atMs >= startMs)));
    if (!o.closesOnly) return left;
    // External: an order that only closes is cut to the position without a trade when that gets smaller, so what it ended with may be less than it had.
    const uncut = min(sub(o.sent, sum(trades.filter((f) => f.atMs < startMs))), abs(held));
    if (min(left, abs(held)) === uncut) return uncut;
    const cutBefore = fills.some(
      (f) =>
        f.coin === o.coin &&
        f.atMs >= o.placedAtMs &&
        f.atMs < startMs &&
        abs(f.side === 'buy' ? add(f.before, f.size) : sub(f.before, f.size)) < uncut,
    );
    return o.placedAtMs < tradesFromMs || cutBefore ? null : uncut;
  };

  let leftOut = 0;
  let elsewhere = false;
  const found: { readonly o: RealPastOrder; readonly order: ReplayInitialOrder }[] = [];
  const unsafe = new Set<string>();
  for (const o of known.values()) {
    if (!stood(o)) continue;
    const held = positions.get(o.coin);
    if (held === undefined) {
      elsewhere = true;
      continue;
    }
    const entry = o.behind === null ? undefined : known.get(o.behind);
    const waits = entry !== undefined && stood(entry);
    if (o.closesOnly && !waits && held > ZERO !== (o.side === 'sell')) continue;
    const inBook = o.kind === 'limit' || reached(o);
    const size = inBook
      ? leftThen(o, held)
      : o.wholePosition && o.sent === ZERO
        ? abs(held)
        : o.closesOnly && !waits
          ? min(o.sent, abs(held))
          : o.sent;
    // One that still stood by the list of past orders and is missing among those that stand ended at a time nobody tells.
    const lost = o.endedAtMs === null && !now.has(o.id);
    if (lost || size === null || o.kind === 'unknown' || (inBook && !o.limit)) {
      leftOut += 1;
      if (waits && entry) unsafe.add(entry.id);
      continue;
    }
    if (size <= ZERO) continue;
    found.push({
      o,
      order: {
        id: o.id,
        symbol: symbolOf(o.coin),
        side: o.side,
        kind: inBook ? 'limit' : o.kind,
        orderType: o.limit ? 'limit' : 'market',
        price: o.price,
        triggerPrice: inBook ? null : o.trigger,
        size,
        reduceOnly: o.closesOnly,
        ...(waits && entry ? { parentId: entry.id } : {}),
      },
    });
  }
  // An entry whose stop can't be told isn't filled without it.
  const told = new Set(found.map(({ o }) => o.id).filter((id) => !unsafe.has(id)));
  const kept = found.filter(({ o, order }) => told.has(o.id) && (order.parentId === undefined || told.has(order.parentId)));
  leftOut += found.length - kept.length;
  const nameOf = new Map(kept.map(({ o }, n) => [o.id, `then-${n + 1}`]));
  return {
    orders: kept
      .sort((a, b) => a.o.placedAtMs - b.o.placedAtMs)
      .map(({ o, order: { parentId, ...order } }) => {
        const parent = parentId === undefined ? undefined : nameOf.get(parentId);
        // The exchange's own number of an order would say whose a lent account is.
        return { ...order, id: nameOf.get(o.id) ?? order.id, ...(parent === undefined ? {} : { parentId: parent }) };
      }),
    leftOut,
    elsewhere,
    whole: past.fromMs !== null && past.fromMs <= startMs,
  };
}
