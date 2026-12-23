import { parseAmount } from '../../../../shared/money';
import { canonicalDecimal } from '../../venue-api';
import { liquidatedFirst } from './exit-figures';

/** The same judgement for an order that isn't a position yet: its stop as typed, against the liquidation worked out for it. */
export function stopPastLiquidation(input: {
  side: 'buy' | 'sell';
  stop: string;
  liquidation: string | null;
  reduceOnly: boolean;
}): boolean {
  if (input.reduceOnly || input.liquidation === null || input.stop.trim() === '') return false;
  let stop: string;
  try {
    stop = canonicalDecimal(input.stop);
  } catch {
    return false;
  }
  if (parseAmount(stop) <= 0n) return false;
  const side = input.side === 'buy' ? 'long' : 'short';
  return liquidatedFirst({ side, liquidationPrice: { known: true, value: input.liquidation } }, stop) === true;
}
