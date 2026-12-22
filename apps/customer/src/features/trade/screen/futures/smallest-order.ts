import { num } from '../../../../data/figures';
import { parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { positionValue } from './position-figures';

export interface UnderSmallest {
  readonly worth: string;
  readonly least: string;
}

export function underSmallestOrder(market: VenueMarket, order: { size: string; markPrice: string }): UnderSmallest | null {
  const least = market.minOrderNotional ?? null;
  const worth = parseAmount(order.markPrice) > 0n ? positionValue(order) : null;
  return least !== null && worth !== null && parseAmount(worth) < parseAmount(least) ? { worth, least } : null;
}

export function smallestWords({ worth, least }: UnderSmallest): UnderSmallest {
  const cents = num.cents(worth);
  return { worth: cents === num.cents(least) ? num.exactPrice(worth) : cents, least: num.exact(least) };
}
