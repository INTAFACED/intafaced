import { venueBound } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueBestPrices, VenuePosition } from '../../../features/trade/venue-api';
import { slippageLimit } from '../desk/venue-desk';

/**
 * A market close's worst price: the owner's close tolerance (`/venue/status` `closeSlippageBps`, svc-trade's
 * TRADE_CLOSE_SLIPPAGE_BPS) from the venue's best price on the side the close meets, else from the mark. With the
 * tolerance blank svc-trade refuses the close by name (`trade.close_slippage_unset`); never a tolerance of our own.
 */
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
 * A close's worst price: the owner's close tolerance from the mark, against the position, on the venue's price rule
 * rounded toward the mark (a long's sell up, a short's buy down; `venueBound`). Blank sends the mark itself, which
 * svc-trade refuses by name (`trade.close_slippage_unset`) before anything is signed.
 */
export function closeWorstPrice(position: VenuePosition, tick: string, closeSlippageBps: number | null): string {
  const mark = parseAmount(position.markPrice);
  const bps = BigInt(closeSlippageBps ?? 0);
  const raw = position.side === 'long' ? (mark * (10_000n - bps)) / 10_000n : (mark * (10_000n + bps)) / 10_000n;
  return venueBound(position.side === 'long' ? 'sell' : 'buy', { moved: formatAmount(raw), reference: formatAmount(mark), tick });
}
