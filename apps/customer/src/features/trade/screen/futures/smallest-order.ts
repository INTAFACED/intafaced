import { num } from '../../../../data/figures';
import { parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../venue-api';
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

/** Why a part of a position can't be closed by itself: nothing goes or nothing stays, or it is worth less than the exchange takes. */
export function partTooSmall(
  market: VenueMarket,
  position: Pick<VenuePosition, 'size' | 'markPrice'>,
  part: string,
): 'no part' | UnderSmallest | null {
  const [goes, whole] = [parseAmount(part), parseAmount(position.size)];
  if (goes <= 0n || goes >= whole) return 'no part';
  return underSmallestOrder(market, { size: part, markPrice: position.markPrice });
}

export function smallestWords({ worth, least }: UnderSmallest): UnderSmallest {
  const cents = num.cents(worth);
  return { worth: cents === num.cents(least) ? num.exactPrice(worth) : cents, least: num.exact(least) };
}
