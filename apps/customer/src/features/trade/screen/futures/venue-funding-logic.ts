import { annualisedFundingRate } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../../shared/money';

/** A funding interval in hours when it is whole hours, else in seconds. */
export function intervalText(seconds: number): string {
  return seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds}s`;
}

/**
 * The venue's rate a year at its own interval, as svc-trade counts each published history row's (`annualisedFundingRate`:
 * the rate times the whole periods in a year), a fraction like the rate; null when the interval makes no whole count.
 */
export function annualisedOf(rate: string, intervalSeconds: number | null): string | null {
  if (intervalSeconds === null) return null;
  try {
    return formatAmount(annualisedFundingRate({ rate: parseAmount(rate), intervalSeconds }));
  } catch {
    return null;
  }
}

/**
 * What a position on `side` does with funding at `rate` (intafaced issue 14857): at a positive rate the longs pay the
 * shorts, at a negative one the shorts pay the longs, and at zero no one pays.
 */
export function fundingDirection(rate: string, side: 'buy' | 'sell'): 'pays' | 'receives' | 'none' {
  const r = parseAmount(rate);
  if (r === 0n) return 'none';
  return r > 0n === (side === 'buy') ? 'pays' : 'receives';
}
