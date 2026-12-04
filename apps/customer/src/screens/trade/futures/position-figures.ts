import { dec, decOrNull, ratio, times } from '../../../data/decimal';
import type { VenuePosition } from '../../../features/trade/venue-api';

/**
 * The figures the perp desk's tables work out from what the venue already reports (issue 12900), exact and never
 * guessed: an unknown input gives null, shown as a dash.
 */

/** A position's market value: its size at the venue's mark. */
export function positionValue(position: Pick<VenuePosition, 'size' | 'markPrice'>): string | null {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : decOrNull(times(size, mark));
}

/** A position's open result as a ratio of what it cost: the unrealised result over its size at the entry price. */
export function openResultRatio(position: Pick<VenuePosition, 'size' | 'entryPrice' | 'unrealisedPnl'>): string | null {
  const size = dec(position.size);
  const entry = dec(position.entryPrice);
  const result = dec(position.unrealisedPnl);
  if (size === null || entry === null || result === null) return null;
  return decOrNull(ratio(result, times(size, entry)));
}

/** An order's total cost: what filled, at its average fill price; null until something filled at a known price. */
export function orderTotal(filled: string, averagePrice: string | null): string | null {
  const amount = dec(filled);
  const price = dec(averagePrice);
  if (amount === null || price === null || amount === 0n) return null;
  return decOrNull(times(amount, price));
}
