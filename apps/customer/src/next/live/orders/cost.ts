import { add, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Book, InAndOut, Level } from '../../plug';

export type Depth = Pick<Book, 'bids' | 'asks'>;

/** What `size` costs or brings in when it takes the best levels first. Null: the book we see ends before it. */
function walk(levels: readonly Level[], size: Scaled): Scaled | null {
  let left = size;
  let paid = ZERO;
  for (const one of levels) {
    const [price, amount] = [dec(one.price), dec(one.size)];
    if (price === null || amount === null) return null;
    const take = amount < left ? amount : left;
    paid = add(paid, times(take, price));
    left = sub(left, take);
    if (left <= ZERO) return paid;
  }
  return null;
}

export interface Taken {
  /** What the whole order costs or brings in, and its average price. */
  readonly paid: Scaled;
  readonly average: string;
  /** What the size costs beyond the best price. */
  readonly slippage: string;
}
/** A market order of this size, filled in the book of now. */
export function taken(book: Depth | null, side: 'buy' | 'sell', size: string): Taken | null {
  const levels = (side === 'buy' ? book?.asks : book?.bids) ?? [];
  const [amount, best] = [dec(size), dec(levels[0]?.price)];
  if (amount === null || amount <= ZERO || best === null) return null;
  const paid = walk(levels, amount);
  const average = paid === null ? null : ratio(paid, amount);
  if (paid === null || average === null) return null;
  const off = sub(paid, times(amount, best));
  return { paid, average: str(average), slippage: str(off < ZERO ? -off : off) };
}

/** Bought and sold again at once, both at the market. `takerBps`: the exchange's and our fee together. The parts add up to `total`. */
export function inAndOut(book: Depth | null, size: string, takerBps: string | null): InAndOut | null {
  const [buy, sell] = [taken(book, 'buy', size), taken(book, 'sell', size)];
  const [bps, amount, ask, bid] = [dec(takerBps), dec(size), dec(book?.asks[0]?.price), dec(book?.bids[0]?.price)];
  if (!buy || !sell || bps === null || amount === null || ask === null || bid === null) return null;
  const spread = sub(times(amount, ask), times(amount, bid));
  const slippage = sub(sub(buy.paid, sell.paid), spread);
  const fees = times(add(buy.paid, sell.paid), bps) / 10_000n;
  return { total: str(add(add(spread, slippage), fees)), spread: str(spread), slippage: str(slippage), fees: str(fees) };
}

/**
 * More lots can only worsen the average entry, so the lots affordable at that
 * average can only fall. Find the last whole lot that fits both constraints.
 * Never extrapolate past visible depth or the price we can actually sign.
 */
export function lossSize(
  book: Depth,
  side: 'buy' | 'sell',
  limit: string,
  step: string,
  atBest: string,
  affordable: (entry: string) => string | null,
): string | null {
  const levels = side === 'buy' ? book.asks : book.bids;
  const lot = dec(step),
    cap = dec(limit),
    upper = dec(atBest);
  if (!lot || lot < ZERO || !cap || !upper || upper < ZERO) return null;
  let visible = ZERO;
  let previous: Scaled | null = null;
  for (const level of levels) {
    const price = dec(level.price),
      size = dec(level.size);
    if (!price || price < ZERO || !size || size < ZERO) return null;
    if (previous !== null && (side === 'buy' ? previous > price : previous < price)) return null;
    if (side === 'buy' ? price > cap : price < cap) break;
    visible = add(visible, size);
    if (previous === null && visible >= upper) return str(upper);
    if (visible >= upper) break;
    previous = price;
  }
  const fits = (lots: bigint) => {
    const fill = taken(book, side, str(lots * lot));
    return fill ? dec(affordable(fill.average)) : null;
  };
  let lo = ZERO,
    hi = (visible < upper ? visible : upper) / lot;
  if (!hi) return null;
  const allowed = fits(hi);
  if (allowed === null || allowed > hi * lot) return null;
  if (allowed === hi * lot) return str(allowed);
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n;
    const max = fits(mid);
    if (max === null) return null;
    if (mid * lot <= max) lo = mid;
    else hi = mid;
  }
  return lo > ZERO ? str(lo * lot) : null;
}
