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

export function widerThanCap(bps: string, cap: string): boolean {
  return parseAmount(bps) > parseAmount(cap);
}
