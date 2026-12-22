import { add, dec, str, sumOf, times, ZERO, type Scaled } from '../../data/decimal';
import { dayIn } from '../../shared/time';
import type { Preferences } from '../../shared/preferences';
import { bpsToPercent, type VenueFeeRates, type VenueFeeTier, type VenueFeeTiers, type VenueFill, type VenuePublicFees } from '../trade';

export type Product = 'perpetual' | 'spot';
export type Rate = VenueFeeRates['makerFeeBps'];
export type Market = VenuePublicFees['value']['markets'][number];
export type Account = VenueFeeTier['value']['account'];

export const PAID_DAYS = 30;
export const DAY_MS = 86_400_000;
export const EXAMPLE = '1000';
const BPS = 10_000n;

export function drawnPercent(bps: string): string {
  const [whole = '0', fraction = ''] = bpsToPercent(bps).split('.');
  return `${whole}.${fraction.padEnd(3, '0')}`;
}

export function addRates(a: Rate, b: Rate): Rate {
  const x = a.known ? dec(a.value) : null;
  const y = b.known ? dec(b.value) : null;
  return x === null || y === null ? { known: false } : { known: true, value: str(add(x, y)) };
}

export function marketFor(markets: readonly Market[], product: Product): Market | null {
  const of = markets.filter((m) => m.kind === product);
  return of.find((m) => m.symbol.startsWith('BTC')) ?? of[0] ?? null;
}

export const ratedByTier = ({ markets, schedule }: VenuePublicFees['value']): boolean =>
  Boolean(schedule.tiers?.length) && markets.every((m) => !m.makerFeeBps.known && !m.takerFeeBps.known);

export function venueRates(
  account: Account,
  market: Market | null,
  product: Product,
  fees: VenuePublicFees['value'] | null,
): { rates: VenueFeeRates; yours: boolean; tier: string | null } {
  const own = account?.[product];
  if (own && (own.makerFeeBps.known || own.takerFeeBps.known)) return { rates: own, yours: true, tier: account.tierName };
  const first = fees && ratedByTier(fees) ? fees.schedule.tiers?.[0] : undefined;
  if (first) return { rates: first[product], yours: false, tier: first.name };
  return {
    rates: market ?? { makerFeeBps: { known: false }, takerFeeBps: { known: false } },
    yours: false,
    tier: null,
  };
}

export function exampleCost(venue: Rate, ours: Rate): { total: string; venue: string; ours: string } | null {
  const v = venue.known ? dec(venue.value) : null;
  const o = ours.known ? dec(ours.value) : null;
  if (v === null || o === null || v < 0n) return null;
  const of = (bps: Scaled) => times(dec(EXAMPLE) ?? ZERO, bps) / BPS;
  return { total: str(add(of(v), of(o))), venue: str(of(v)), ours: str(of(o)) };
}

export type Place = {
  tier: string;
  from: string;
  next: { name: string; from: string; left: string | null } | null;
  share: number | null;
};

export function placeIn(schedule: VenueFeeTiers, account: Account): Place | null {
  const tiers = schedule.tiers;
  const at = tiers && account?.tierName ? tiers.findIndex((x) => x.name === account.tierName) : -1;
  const here = tiers?.[at];
  if (!tiers || !here) return null;
  const next = tiers[at + 1] ?? null;
  const volume = account?.volume.known ? dec(account.volume.value) : null;
  if (!next) return { tier: here.name, from: here.fromVolume, next: null, share: 1 };
  const from = dec(here.fromVolume) ?? ZERO;
  const to = dec(next.fromVolume) ?? ZERO;
  const left = volume === null ? null : to > volume ? to - volume : ZERO;
  const share = volume === null || to <= from ? null : Number(((volume > from ? volume - from : ZERO) * 1000n) / (to - from)) / 1000;
  return {
    tier: here.name,
    from: here.fromVolume,
    next: { name: next.name, from: next.fromVolume, left: left === null ? null : str(left) },
    share,
  };
}

export function takerSaved(schedule: VenueFeeTiers, place: Place, product: Product): string | null {
  const rate = (name: string) => {
    const r = schedule.tiers?.find((x) => x.name === name)?.[product].takerFeeBps;
    return r?.known ? dec(r.value) : null;
  };
  const now = rate(place.tier);
  const then = place.next ? rate(place.next.name) : null;
  return now !== null && then !== null && now > then ? str(now - then) : null;
}

export type Paid = {
  total: string;
  venue: string;
  ours: string;
  rebates: string;
  others: readonly { asset: string; paid: string }[];
  days: readonly number[];
};

export function paidIn(fills: readonly VenueFill[], asset: string, now: number, zone: Preferences['timeZone']): Paid {
  const keys = Array.from({ length: PAID_DAYS }, (_, i) => dayIn(new Date(now - (PAID_DAYS - 1 - i) * DAY_MS).toISOString(), zone));
  const byDay = new Map<string, Scaled>(keys.map((k) => [k, ZERO]));
  const others = new Map<string, Scaled>();
  const venue: Scaled[] = [];
  const ours: Scaled[] = [];
  const rebates: Scaled[] = [];
  for (const fill of fills) {
    const charged = dec(fill.venueFee) ?? ZERO;
    const builder = dec(fill.builderFee) ?? ZERO;
    const cost = (charged > 0n ? charged : ZERO) + builder;
    if (fill.feeAsset !== asset) {
      others.set(fill.feeAsset, (others.get(fill.feeAsset) ?? ZERO) + cost);
      continue;
    }
    if (charged < 0n) rebates.push(-charged);
    else venue.push(charged);
    ours.push(builder);
    const day = dayIn(fill.filledAt, zone);
    if (byDay.has(day)) byDay.set(day, (byDay.get(day) ?? ZERO) + cost);
  }
  const top = [...byDay.values()].reduce((a, b) => (b > a ? b : a), ZERO);
  return {
    total: str(sumOf(venue) + sumOf(ours)),
    venue: str(sumOf(venue)),
    ours: str(sumOf(ours)),
    rebates: str(sumOf(rebates)),
    others: [...others].filter(([, paid]) => paid > 0n).map(([name, paid]) => ({ asset: name, paid: str(paid) })),
    days: keys.map((k) => (top === 0n ? 0 : Number(((byDay.get(k) ?? ZERO) * 1000n) / top) / 1000)),
  };
}

export function feeOn(notional: string, rate: Rate): string | null {
  const amount = dec(notional);
  const bps = rate.known ? dec(rate.value) : null;
  return amount === null || bps === null || amount <= 0n ? null : str(times(amount, bps) / BPS);
}

export function tradesToReach(left: string | null, notional: string): string | null {
  const need = dec(left);
  const each = dec(notional);
  if (need === null || each === null || each <= 0n) return null;
  return String((need + each - 1n) / each);
}
