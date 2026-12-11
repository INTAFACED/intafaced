import { add, compare, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { MaybeKnown, VenueAssetAmount, VenueOrderPreview } from '@intafaced/venue-contracts';

export interface RankedCandidate {
  readonly venueId: string;
  readonly preview: VenueOrderPreview;
}

export interface CandidateCost {
  readonly venueId: string;
  readonly fillsNow: Amount | null;
  readonly averagePrice: Amount | null;
  readonly fillsWhole: boolean;
  readonly notional: Amount;
  readonly knownFees: Amount;
  readonly total: Amount;
  readonly unknownFees: readonly ('venue_fee' | 'builder_fee')[];
}

export type RouteReasonCode =
  | 'only_venue'
  | 'fills_whole'
  | 'lowest_cost'
  | 'fills_most'
  | 'tie_by_id';

export interface RankedRoute {
  readonly chosen: CandidateCost;
  readonly others: readonly CandidateCost[];
  readonly reason: RouteReasonCode;
}

function inQuote(fee: MaybeKnown<VenueAssetAmount>, assets: MarketAssets, averagePrice: Amount | null): Amount | null {
  if (!fee.known) return null;
  if (fee.value.amount === ZERO) return ZERO;
  if (fee.value.asset === assets.quote) return fee.value.amount;
  if (fee.value.asset === assets.base && averagePrice !== null) return mul(fee.value.amount, averagePrice, 'ceil');
  return null;
}

export interface MarketAssets {
  readonly base: string;
  readonly quote: string;
}

function costOf(c: RankedCandidate, side: 'buy' | 'sell', size: Amount, assets: MarketAssets): CandidateCost {
  const p = c.preview;
  const fillsNow = p.fill.known ? p.fill.value.amount : null;
  const averagePrice = p.fill.known ? p.fill.value.averagePrice : null;
  const notional = fillsNow !== null && averagePrice !== null ? mul(fillsNow, averagePrice, side === 'buy' ? 'ceil' : 'floor') : ZERO;
  const unknownFees: ('venue_fee' | 'builder_fee')[] = [];
  let knownFees = ZERO;
  const venueFee = inQuote(p.venueFee, assets, averagePrice);
  if (venueFee === null) unknownFees.push('venue_fee');
  else knownFees = add(knownFees, venueFee);
  const builderFee = inQuote(p.builderFee, assets, averagePrice);
  if (builderFee === null) unknownFees.push('builder_fee');
  else knownFees = add(knownFees, builderFee);
  return {
    venueId: c.venueId,
    fillsNow,
    averagePrice,
    fillsWhole: fillsNow !== null && compare(fillsNow, size) >= 0,
    notional,
    knownFees,
    total: side === 'buy' ? add(notional, knownFees) : sub(notional, knownFees),
    unknownFees,
  };
}

function perUnit(a: CandidateCost, b: CandidateCost): -1 | 0 | 1 {
  const af = a.fillsNow ?? ZERO;
  const bf = b.fillsNow ?? ZERO;
  return compare(mul(a.total, bf), mul(b.total, af));
}

export function rankRoute(
  candidates: readonly RankedCandidate[],
  order: { readonly side: 'buy' | 'sell'; readonly amount: Amount },
  assets: MarketAssets,
): RankedRoute | null {
  if (candidates.length === 0) return null;
  const costs = candidates.map((c) => costOf(c, order.side, order.amount, assets));
  const better = order.side === 'buy' ? 1 : -1;
  const cmp = (a: CandidateCost, b: CandidateCost): number => {
    if (a.fillsWhole !== b.fillsWhole) return a.fillsWhole ? -1 : 1;
    if (!a.fillsWhole) {
      const fa = a.fillsNow ?? ZERO;
      const fb = b.fillsNow ?? ZERO;
      if (compare(fa, fb) !== 0) return compare(fb, fa);
      if (compare(fa, ZERO) === 0) return a.venueId < b.venueId ? -1 : a.venueId > b.venueId ? 1 : 0;
      const u = perUnit(a, b);
      if (u !== 0) return u * better;
    } else {
      const t = compare(a.total, b.total);
      if (t !== 0) return t * better;
    }
    return a.venueId < b.venueId ? -1 : a.venueId > b.venueId ? 1 : 0;
  };
  const sorted = [...costs].sort(cmp);
  const chosen = sorted[0]!;
  const others = sorted.slice(1);
  let reason: RouteReasonCode;
  if (others.length === 0) reason = 'only_venue';
  else {
    const next = others[0]!;
    if (chosen.fillsWhole && !next.fillsWhole) reason = 'fills_whole';
    else if (!chosen.fillsWhole && compare(chosen.fillsNow ?? ZERO, next.fillsNow ?? ZERO) !== 0) reason = 'fills_most';
    else if (chosen.fillsWhole ? compare(chosen.total, next.total) !== 0 : perUnit(chosen, next) !== 0) reason = 'lowest_cost';
    else reason = 'tie_by_id';
  }
  return { chosen, others, reason };
}
