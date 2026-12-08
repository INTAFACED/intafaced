/**
 * The slippage a market order's worst price allows, in basis points from the best price it meets: what the review states
 * beside that worst price (issue 14397). On a perpetual the trader's typed worst price is the one sent; the desk's cap
 * only fills the box in, so a review naming the cap alone would describe another order. Rounded up to a hundredth of a
 * basis point, so it never understates what the order may pay; null when the best price is unknown or not positive.
 */
import { parseAmount } from '../../../../shared/money';

export function worstPriceSlippageBps(side: 'buy' | 'sell', worst: string, best: string | null): string | null {
  if (best === null) return null;
  const reference = parseAmount(best);
  if (reference <= 0n) return null;
  const moved = side === 'buy' ? parseAmount(worst) - reference : reference - parseAmount(worst);
  if (moved <= 0n) return '0';
  const hundredths = (moved * 1_000_000n + reference - 1n) / reference;
  const whole = hundredths / 100n;
  const part = (hundredths % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return part ? `${whole}.${part}` : `${whole}`;
}

/** True when the order's own slippage is wider than the desk's published cap. */
export function widerThanCap(bps: string, cap: string): boolean {
  return parseAmount(bps) > parseAmount(cap);
}
