import { formatAmount, parseAmount } from '@intafaced/money-math';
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
    stop = formatAmount(parseAmount(input.stop.trim()));
  } catch {
    return false;
  }
  if (parseAmount(stop) <= 0n) return false;
  const side = input.side === 'buy' ? 'long' : 'short';
  return liquidatedFirst({ side, liquidationPrice: { known: true, value: input.liquidation } }, stop) === true;
}
