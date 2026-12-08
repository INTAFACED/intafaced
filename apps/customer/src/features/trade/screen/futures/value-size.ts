import { formatAmount, parseAmount } from '../../../../shared/money';
import { amountForValue, valueOf } from '../desk/venue-desk';

export type ValueSize =
  | { readonly ok: true; readonly size: string }
  | { readonly ok: false; readonly reason: 'no_value' | 'no_price' }
  | { readonly ok: false; readonly reason: 'below_minimum'; readonly minSize: string; readonly minValue: string };

const positive = (text: string | null): bigint | null => {
  try {
    const scaled = parseAmount((text ?? '').trim());
    return scaled > 0n ? scaled : null;
  } catch {
    return null;
  }
};

export function sizingPrice(type: 'limit' | 'market', side: 'buy' | 'sell', price: string, bid: string | null): string {
  if (type === 'limit' || side === 'buy') return price;
  const worst = positive(price);
  const best = positive(bid);
  return bid !== null && best !== null && (worst === null || best > worst) ? bid : price;
}

export function smallestSize(price: string | null, lot: string, minNotional: string | null): string {
  return price === null || positive(price) === null ? lot : smallestOrder(price, lot, positive(minNotional), price).minSize;
}

/**
 * The size a typed value buys at `price`. `worthAt` is the price the venue values the order at for its smallest order
 * (`valuedAt`: a buy above the best ask is worth what it fills at); it is `price` when not given. The smallest order is
 * sized at `worthAt` and its value named at `price`, so typing that value buys that size.
 */
export function sizeFromValue(input: {
  value: string;
  price: string | null;
  lot: string;
  minNotional: string | null;
  worthAt?: string | null;
}): ValueSize {
  const { value, price, lot, minNotional } = input;
  if (positive(value) === null) return { ok: false, reason: 'no_value' };
  if (price === null || positive(price) === null) return { ok: false, reason: 'no_price' };
  const judged = input.worthAt != null && positive(input.worthAt) !== null ? input.worthAt : price;
  const size = amountForValue(value, price, lot);
  const worth = size === null ? null : positive(valueOf(size, judged));
  const min = positive(minNotional);
  if (size !== null && (min === null || (worth !== null && worth >= min))) return { ok: true, size };
  return smallestOrder(judged, lot, min, price);
}

function smallestOrder(judged: string, lot: string, min: bigint | null, price: string): Extract<ValueSize, { reason: 'below_minimum' }> {
  const step = parseAmount(lot.trim());
  const stepWorth = positive(valueOf(lot, judged));
  const steps = min === null || stepWorth === null || min <= stepWorth ? 1n : (min + stepWorth - 1n) / stepWorth;
  const minSize = formatAmount(steps * step);
  return { ok: false, reason: 'below_minimum', minSize, minValue: valueOf(minSize, price) ?? '0' };
}

/** A typed size under the smallest order, judged at `worthAt` (`price` when not given), its smallest order named at `price`. */
export function sizeBelowMinimum(input: {
  size: string;
  price: string | null;
  lot: string;
  minNotional: string | null;
  worthAt?: string | null;
}): Extract<ValueSize, { reason: 'below_minimum' }> | null {
  const { size, price, lot, minNotional } = input;
  const min = positive(minNotional);
  if (min === null || price === null || positive(price) === null || positive(size) === null) return null;
  const judged = input.worthAt != null && positive(input.worthAt) !== null ? input.worthAt : price;
  const worth = positive(valueOf(size.trim(), judged));
  return worth !== null && worth >= min ? null : smallestOrder(judged, lot, min, price);
}
