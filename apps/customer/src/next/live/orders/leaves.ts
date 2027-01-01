import { netIfClosedAt } from '@intafaced/venue-contracts';
import type { VenuePosition } from '../../../features/trade/venue-api';
import { dec, str, ZERO, type Scaled } from './amounts';

/** What one part makes when it leaves at this price: from its entry, that fee paid. Without what it paid before. */
export function leaves(position: Pick<VenuePosition, 'side' | 'entryPrice'>, size: string, price: string, bps: Scaled): Scaled {
  return netIfClosedAt({
    side: position.side,
    size: dec(size)!,
    entryPrice: dec(position.entryPrice)!,
    openingFees: ZERO,
    closeFeeBps: bps,
    price: dec(price)!,
  });
}
/** The fee alone of leaving with this much at this price. */
export const leavingFee = (size: Scaled, price: string, bps: Scaled): Scaled =>
  -leaves({ side: 'long', entryPrice: price }, str(size), price, bps);
