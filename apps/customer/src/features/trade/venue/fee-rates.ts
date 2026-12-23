import type { VenuePublicFees } from '../venue-api';

export function bpsToPercent(bps: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(bps.trim());
  if (!m) throw new Error(`not a rate in bps: ${bps}`);
  const [, sign, whole, frac = ''] = m;
  const digits = `${whole!.padStart(3, '0')}${frac}`;
  const point = digits.length - frac.length - 2;
  const int = digits.slice(0, point).replace(/^0+(?=\d)/, '');
  const dec = digits.slice(point).replace(/0+$/, '');
  const text = dec ? `${int}.${dec}` : int;
  return text === '0' ? '0' : `${sign}${text}`;
}

/** Whether a perpetual here has a rate of its own (a stock or a metal on Hyperliquid), so one rate doesn't speak for all of them. */
export function perpetualsDiffer({ schedule, markets }: VenuePublicFees['value']): boolean {
  const first = schedule.tiers?.[0]?.perpetual.takerFeeBps;
  return markets.some((m) => m.kind === 'perpetual' && first?.known && (!m.takerFeeBps.known || m.takerFeeBps.value !== first.value));
}

export type RateShown =
  { readonly kind: 'zero' } | { readonly kind: 'rebate'; readonly value: string } | { readonly kind: 'fee'; readonly value: string };

export function rateShown(bps: string): RateShown {
  const pct = bpsToPercent(bps);
  if (pct === '0') return { kind: 'zero' };
  return pct.startsWith('-') ? { kind: 'rebate', value: pct.slice(1) } : { kind: 'fee', value: pct };
}

export function feeShown(amount: string): RateShown {
  const t = amount.trim();
  if (/^-?0*(\.0*)?$/.test(t)) return { kind: 'zero' };
  return t.startsWith('-') ? { kind: 'rebate', value: t.slice(1) } : { kind: 'fee', value: t };
}
