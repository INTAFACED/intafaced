import { venueBound } from '@intafaced/contracts/venue-price';
import type { VenueBookRead } from '@intafaced/contracts/trade-venue-door';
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

/**
 * What a close of this size gets on average from the book as it is read, rounded against it. What the book doesn't show inside the
 * worst price counts at the worst price, as the review's fees do.
 */
export function closeAverage(
  position: Pick<VenuePosition, 'side'>,
  { bids, asks }: Pick<VenueBookRead['value'], 'bids' | 'asks'>,
  { amount, worst }: { amount: string; worst: string },
): string | null {
  const sells = position.side === 'long';
  const [size, bound] = [parseAmount(amount), parseAmount(worst)];
  if (size <= 0n) return null;
  let left = size;
  let value = 0n;
  for (const level of sells ? bids : asks) {
    const price = parseAmount(level.price);
    if (left === 0n || (sells ? price < bound : price > bound)) break;
    const shown = parseAmount(level.amount);
    const takes = shown < left ? shown : left;
    value += takes * price;
    left -= takes;
  }
  value += left * bound;
  return formatAmount(sells ? value / size : (value + size - 1n) / size);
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
