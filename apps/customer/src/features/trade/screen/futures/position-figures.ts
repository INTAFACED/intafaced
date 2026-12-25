import { dec, decOrNull, times } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';

export function positionValue(position: Pick<VenuePosition, 'size' | 'markPrice'>): string | null {
  const size = dec(position.size);
  const mark = dec(position.markPrice);
  return size === null || mark === null ? null : decOrNull(times(size, mark));
}
