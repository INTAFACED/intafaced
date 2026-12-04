import { formatAmount, parseAmount } from '../../../shared/money';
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

export function minimumPrice(
  type: 'limit' | 'market',
  side: 'buy' | 'sell',
  price: string,
  book: { readonly bid: string | null; readonly ask: string | null },
): string {
  if (type === 'limit') return price;
  if (side === 'sell') return sizingPrice(type, side, price, book.bid);
  const worst = positive(price);
  const best = positive(book.ask);
  return book.ask !== null && best !== null && worst !== null && best < worst ? book.ask : price;
}

export function sizeFromValue(input: {
  value: string;
  price: string | null;
  lot: string;
  minNotional: string | null;
  minAt?: string | null;
}): ValueSize {
  const { value, price, lot, minNotional } = input;
  if (positive(value) === null) return { ok: false, reason: 'no_value' };
  if (price === null || positive(price) === null) return { ok: false, reason: 'no_price' };
  const minAt = input.minAt != null && positive(input.minAt) !== null ? input.minAt : price;
  const size = amountForValue(value, price, lot);
  const worth = size === null ? null : positive(valueOf(size, minAt));
  const min = positive(minNotional);
  if (size !== null && (min === null || (worth !== null && worth >= min))) return { ok: true, size };
  return smallestOrder(price, lot, min, minAt);
}

function smallestOrder(
  price: string,
  lot: string,
  min: bigint | null,
  minAt: string = price,
): Extract<ValueSize, { reason: 'below_minimum' }> {
  const step = parseAmount(lot.trim());
  const stepWorth = positive(valueOf(lot, minAt));
  const steps = min === null || stepWorth === null || min <= stepWorth ? 1n : (min + stepWorth - 1n) / stepWorth;
  const minSize = formatAmount(steps * step);
  return { ok: false, reason: 'below_minimum', minSize, minValue: valueOf(minSize, price) ?? '0' };
}

export function sizeBelowMinimum(input: {
  size: string;
  price: string | null;
  lot: string;
  minNotional: string | null;
}): Extract<ValueSize, { reason: 'below_minimum' }> | null {
  const { size, price, lot, minNotional } = input;
  const min = positive(minNotional);
  if (min === null || price === null || positive(price) === null || positive(size) === null) return null;
  const worth = positive(valueOf(size.trim(), price));
  return worth !== null && worth >= min ? null : smallestOrder(price, lot, min);
}
