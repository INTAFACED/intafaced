import { annualisedFundingRate } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../../shared/money';

export function intervalText(seconds: number): string {
  return seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds}s`;
}

export function annualisedOf(rate: string, intervalSeconds: number | null): string | null {
  if (intervalSeconds === null) return null;
  try {
    return formatAmount(annualisedFundingRate({ rate: parseAmount(rate), intervalSeconds }));
  } catch {
    return null;
  }
}

export function fundingDirection(rate: string, side: 'buy' | 'sell'): 'pays' | 'receives' | 'none' {
  const r = parseAmount(rate);
  if (r === 0n) return 'none';
  return r > 0n === (side === 'buy') ? 'pays' : 'receives';
}
