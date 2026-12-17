import { parseAmount } from '../../../../shared/money';
import { canonicalDecimal } from '../../venue-api';

export function stopPastLiquidation(input: {
  side: 'buy' | 'sell';
  stop: string;
  liquidation: string | null;
  reduceOnly: boolean;
}): boolean {
  if (input.reduceOnly || input.liquidation === null || input.stop.trim() === '') return false;
  let stop: bigint;
  let liquidation: bigint;
  try {
    stop = parseAmount(canonicalDecimal(input.stop));
    liquidation = parseAmount(input.liquidation);
  } catch {
    return false;
  }
  if (stop <= 0n) return false;
  return input.side === 'buy' ? stop <= liquidation : stop >= liquidation;
}
