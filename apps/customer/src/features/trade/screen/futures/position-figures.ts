import { dec, decOrNull, ratio, times } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';

export function positionValue(position: Pick<VenuePosition, 'size' | 'markPrice'>): string | null {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : decOrNull(times(size, mark));
}

export function openResultRatio(position: Pick<VenuePosition, 'size' | 'entryPrice' | 'unrealisedPnl'>): string | null {
  const size = dec(position.size);
  const entry = dec(position.entryPrice);
  const result = dec(position.unrealisedPnl);
  if (size === null || entry === null || result === null) return null;
  return decOrNull(ratio(result, times(size, entry)));
}

export function orderTotal(filled: string, averagePrice: string | null): string | null {
  const amount = dec(filled);
  const price = dec(averagePrice);
  if (amount === null || price === null || amount === 0n) return null;
  return decOrNull(times(amount, price));
}
