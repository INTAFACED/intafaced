import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { add, compare, dec, ratio, str, sub, times, ZERO } from '../../data/decimal';
import type { Book, Dec, Level, Position, Time, WhatIf } from '../plug';

const DAY_MS = 86_400_000;

/** The sizes a screen may ask about, in the quote currency. */
const SIZES = ['1000', '5000', '10000', '25000', '50000', '100000', '250000', '500000', '1000000'] as const;
const IN_BPS = dec('10000')!;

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
/** A position when the market reaches this price. What comes first on the way there ends it, and what it made stops at that level. */
export function standsAt(
  one: Pick<Position, 'side' | 'size' | 'entry' | 'stop' | 'target' | 'liquidation'>,
  asked: Dec,
): { price: Dec; profit: bigint; ends: Ends } {
  const long = one.side === 'long';
  const at = dec(asked) ?? ZERO;
  const passed = (level: Dec | null | undefined, ends: Ends, falls: boolean) => {
    const there = dec(level);
    return there !== null && (falls === long ? at <= there : at >= there) ? [{ there, ends }] : [];
  };
  const [first] = [
    ...passed(one.stop?.trigger, 'stop', true),
    ...passed(one.liquidation, 'liquidation', true),
    ...passed(one.target?.trigger, 'target', false),
  ].sort((a, b) => (long ? compare(b.there, a.there) : compare(a.there, b.there)));
  const price = first?.there ?? at;
  const made = times(sub(price, dec(one.entry) ?? ZERO), dec(one.size) ?? ZERO);
  return { price: str(price), profit: long ? made : -made, ends: first?.ends ?? null };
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
