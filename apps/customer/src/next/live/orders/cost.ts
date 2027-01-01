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
