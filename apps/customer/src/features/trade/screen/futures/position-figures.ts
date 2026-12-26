import { dec, decOrNull, times } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';

/** What a position is worth: what the exchange says where it does, because size times its rounded price can be a cent beside that. */
export function positionValue(position: Pick<VenuePosition, 'size' | 'markPrice' | 'value'>): string | null {
  if (position.value !== undefined) return position.value;
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : decOrNull(times(size, mark));
}
