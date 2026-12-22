import { venueBound } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueBestPrices, VenuePosition } from '../../venue-api';
import { slippageLimit } from '../desk/venue-desk';

export function closeMarketPrice(
  position: VenuePosition,
  tick: string,
  read: { value: VenueBestPrices } | null,
  closeSlippageBps: number | null,
): string {
  const side = position.side === 'long' ? 'sell' : 'buy';
  const bound = read && closeSlippageBps !== null ? slippageLimit(side, read.value, String(closeSlippageBps), tick) : null;
  return bound ?? closeWorstPrice(position, tick, closeSlippageBps);
}

export function closeWorstPrice(position: VenuePosition, tick: string, closeSlippageBps: number | null): string {
  const mark = parseAmount(position.markPrice);
  const bps = BigInt(closeSlippageBps ?? 0);
  const raw = position.side === 'long' ? (mark * (10_000n - bps)) / 10_000n : (mark * (10_000n + bps)) / 10_000n;
  return venueBound(position.side === 'long' ? 'sell' : 'buy', { moved: formatAmount(raw), reference: formatAmount(mark), tick });
}

/**
 * A reverse also opens, and the service holds what opens to this same limit at the moment it is sent. The pair asks for nine tenths
 * of the room, so a small move between its review and Confirm doesn't refuse it.
 */
export const reverseWorstPrice = (position: VenuePosition, tick: string, closeSlippageBps: number | null): string =>
  closeWorstPrice(position, tick, closeSlippageBps === null ? null : Math.floor((closeSlippageBps * 9) / 10));
