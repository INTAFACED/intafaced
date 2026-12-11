import { type Amount, ZERO, add, sub, min, mul, div, mulBps, formatAmount } from '@intafaced/ledger-client';
import { allInEffectivePrice, costRefuseToRouteReason, scoreSorCost, type SorCostTerms } from './cost-model.js';
import { isRoutable, type LiquiditySource, type QuoteRequest, type VenueQuote } from './source.js';

export interface RouteLeg {
  readonly venueId: string;
  readonly amount: Amount;
  readonly price: Amount;
  readonly effectivePrice: Amount;
  readonly allInEffectivePrice: Amount;
  readonly feeBps: number;
  readonly expectedImpactBps?: number;
  readonly transferCostBps?: number;
  readonly kind: string;
}

export interface RoutePlan {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly requestedAmount: Amount;
  readonly routedAmount: Amount;
  readonly unfilledAmount: Amount;
  readonly legs: readonly RouteLeg[];
  readonly averageEffectivePrice: Amount | null;
  readonly totalCost: Amount;
  readonly improvementBps: number;
  readonly rejected: readonly RejectedVenue[];
}

export interface RejectedVenue {
  readonly venueId: string;
  readonly reason:
    | 'unhealthy'
    | 'stale'
    | 'no_quote'
    | 'slippage'
    | 'venue_cap'
    | 'filled'
    | 'incomplete_cost'
    | 'zero_weight';
  readonly detail?: string;
}

export interface RouterOptions {
  readonly internalPreferenceBps?: number;
  readonly maxSlippageBps?: number;
  readonly maxVenues?: number;
  readonly maxStalenessMs?: number;
  readonly now?: Date;
  readonly costTermsByVenue?: Readonly<Record<string, SorCostTerms>>;
}

export const ACCEPTED_INTERNAL_PREFERENCE_BPS = 5 as const;

const DEFAULTS = {
  internalPreferenceBps: ACCEPTED_INTERNAL_PREFERENCE_BPS,
  maxSlippageBps: 50,
  maxVenues: 4,
  maxStalenessMs: 5_000,
} as const;

export function capInternalPreferenceBps(requested?: number): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return ACCEPTED_INTERNAL_PREFERENCE_BPS;
  }
  if (requested <= 0) return 0;
  return Math.min(ACCEPTED_INTERNAL_PREFERENCE_BPS, requested);
}

function finiteNonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}

export function effectivePrice(price: Amount, feeBps: number, side: 'buy' | 'sell'): Amount {
  const fee = mulBps(price, feeBps, 'ceil');
  return side === 'buy' ? add(price, fee) : sub(price, fee);
}

function rankKey(effective: Amount, side: 'buy' | 'sell'): Amount {
  return side === 'buy' ? effective : -effective;
}

function preferenceAdjusted(effective: Amount, side: 'buy' | 'sell', isInternal: boolean, prefBps: number): Amount {
  if (!isInternal || prefBps === 0) return effective;
  const advantage = mulBps(effective < 0n ? -effective : effective, prefBps, 'floor');
  return side === 'buy' ? sub(effective, advantage) : add(effective, advantage);
}

interface Candidate {
  readonly source: LiquiditySource;
  readonly quote: VenueQuote;
  readonly effective: Amount;
  readonly allIn: Amount;
  readonly ranking: Amount;
  readonly expectedImpactBps?: number;
  readonly transferCostBps?: number;
}

export async function planRoute(
  request: QuoteRequest,
  sources: readonly LiquiditySource[],
  options: RouterOptions = {},
): Promise<RoutePlan> {
  const opts = {
    ...DEFAULTS,
    now: options.now,
    costTermsByVenue: options.costTermsByVenue,
    maxSlippageBps: finiteNonNegative(options.maxSlippageBps, DEFAULTS.maxSlippageBps),
    maxVenues: positiveInteger(options.maxVenues, DEFAULTS.maxVenues),
    maxStalenessMs: finiteNonNegative(options.maxStalenessMs, DEFAULTS.maxStalenessMs),
    internalPreferenceBps: capInternalPreferenceBps(options.internalPreferenceBps),
  };
  const now = opts.now ?? new Date();
  const rejected: RejectedVenue[] = [];
  const candidates: Candidate[] = [];

  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      if (!isRoutable(source, now, opts.maxStalenessMs)) {
        const health = source.health();
        return {
          source,
          rejection: {
            venueId: source.id,
            reason: health.healthy ? ('stale' as const) : ('unhealthy' as const),
            detail: health.reason ?? `last update ${now.getTime() - health.lastUpdate.getTime()}ms ago`,
          },
        };
      }
      const quote = await source.quote(request);
      return { source, quote };
    }),
  );

  for (const [i, result] of settled.entries()) {
    const source = sources[i]!;

    if (result.status === 'rejected') {
      rejected.push({ venueId: source.id, reason: 'no_quote', detail: String(result.reason) });
      continue;
    }

    const value = result.value;
    if ('rejection' in value && value.rejection) {
      rejected.push(value.rejection);
      continue;
    }

    const quote = 'quote' in value ? value.quote : null;
    if (!quote || quote.amount <= 0n || quote.price <= 0n) {
      rejected.push({ venueId: source.id, reason: 'no_quote' });
      continue;
    }
    if (quote.expiresAt.getTime() <= now.getTime()) {
      rejected.push({ venueId: source.id, reason: 'stale', detail: 'quote expired' });
      continue;
    }

    const feeOnly = effectivePrice(quote.price, quote.feeBps, request.side);
    if (feeOnly <= 0n) {
      rejected.push({ venueId: source.id, reason: 'no_quote', detail: 'effective price after fee is not positive' });
      continue;
    }
    let allIn = feeOnly;
    let expectedImpactBps: number | undefined;
    let transferCostBps: number | undefined;

    if (opts.costTermsByVenue) {
      const terms = opts.costTermsByVenue[source.id];
      if (!terms) {
        rejected.push({
          venueId: source.id,
          reason: 'incomplete_cost',
          detail: 'no SorCostTerms for venue — refuse rather than assume zeros',
        });
        continue;
      }
      const scored = scoreSorCost(terms);
      if (!scored.ok) {
        rejected.push({
          venueId: source.id,
          reason: costRefuseToRouteReason(scored.reason),
          detail: `${scored.reason}: ${scored.detail}`,
        });
        continue;
      }
      allIn = allInEffectivePrice(quote.price, scored.totalCostBps, request.side);
      expectedImpactBps = scored.expectedImpactBps;
      transferCostBps = scored.transferCostBps;
    }

    if (allIn <= 0n) {
      rejected.push({ venueId: source.id, reason: 'no_quote', detail: 'all-in effective price is not positive' });
      continue;
    }
    const adjusted = preferenceAdjusted(allIn, request.side, source.kind === 'internal', opts.internalPreferenceBps);

    candidates.push({
      source,
      quote,
      effective: feeOnly,
      allIn,
      ranking: rankKey(adjusted, request.side),
      expectedImpactBps,
      transferCostBps,
    });
  }

  if (candidates.length === 0) {
    return emptyPlan(request, rejected);
  }

  candidates.sort((a, b) => {
    if (a.ranking !== b.ranking) return a.ranking < b.ranking ? -1 : 1;
    const aInternal = a.source.kind === 'internal' ? 0 : 1;
    const bInternal = b.source.kind === 'internal' ? 0 : 1;
    if (aInternal !== bInternal) return aInternal - bInternal;
    return a.source.health().latencyMs - b.source.health().latencyMs;
  });

  const best = candidates[0]!;
  const bestAllIn = best.allIn;

  const legs: RouteLeg[] = [];
  let remaining = request.amount;

  for (const candidate of candidates) {
    if (remaining <= 0n) {
      rejected.push({ venueId: candidate.source.id, reason: 'filled' });
      continue;
    }
    if (legs.length >= opts.maxVenues) {
      rejected.push({ venueId: candidate.source.id, reason: 'venue_cap' });
      continue;
    }

    const drift = priceDriftBps(bestAllIn, candidate.allIn, request.side);
    if (drift > opts.maxSlippageBps) {
      rejected.push({ venueId: candidate.source.id, reason: 'slippage', detail: `${drift} bps worse than best` });
      continue;
    }

    const take = min(remaining, candidate.quote.amount);
    legs.push({
      venueId: candidate.source.id,
      amount: take,
      price: candidate.quote.price,
      effectivePrice: candidate.effective,
      allInEffectivePrice: candidate.allIn,
      feeBps: candidate.quote.feeBps,
      expectedImpactBps: candidate.expectedImpactBps,
      transferCostBps: candidate.transferCostBps,
      kind: candidate.source.kind,
    });
    remaining = sub(remaining, take);
  }

  const routedAmount = sub(request.amount, remaining);
  const totalCost = legs.reduce((sum, leg) => add(sum, mul(leg.effectivePrice, leg.amount)), ZERO);
  const averageEffectivePrice = routedAmount > 0n ? div(totalCost, routedAmount) : null;
  const averageAllIn =
    routedAmount > 0n
      ? div(
          legs.reduce((sum, leg) => add(sum, mul(leg.allInEffectivePrice, leg.amount)), ZERO),
          routedAmount,
        )
      : ZERO;

  return {
    symbol: request.symbol,
    side: request.side,
    requestedAmount: request.amount,
    routedAmount,
    unfilledAmount: remaining,
    legs,
    averageEffectivePrice,
    totalCost,
    improvementBps: improvementVersusSingleVenue(legs, bestAllIn, averageAllIn, request.side),
    rejected,
  };
}

export function priceDriftBps(best: Amount, price: Amount, side: 'buy' | 'sell'): number {
  const worse = side === 'buy' ? sub(price, best) : sub(best, price);
  if (worse <= 0n) return 0;
  if (best === 0n) return Number.POSITIVE_INFINITY;
  const magnitude = best < 0n ? -best : best;
  return Number(div(mul(worse, 10_000n * 10n ** 18n), magnitude) / 10n ** 18n);
}

function improvementVersusSingleVenue(
  legs: readonly RouteLeg[],
  bestEffective: Amount,
  averageEffective: Amount,
  side: 'buy' | 'sell',
): number {
  if (legs.length <= 1 || bestEffective === 0n) return 0;
  return -priceDriftBps(bestEffective, averageEffective, side);
}

function emptyPlan(request: QuoteRequest, rejected: readonly RejectedVenue[]): RoutePlan {
  return {
    symbol: request.symbol,
    side: request.side,
    requestedAmount: request.amount,
    routedAmount: ZERO,
    unfilledAmount: request.amount,
    legs: [],
    averageEffectivePrice: null,
    totalCost: ZERO,
    improvementBps: 0,
    rejected,
  };
}

export function explainRoute(plan: RoutePlan): string {
  if (plan.legs.length === 0) {
    return `No route for ${formatAmount(plan.requestedAmount)} ${plan.symbol}: ${
      plan.rejected.map((r) => `${r.venueId} (${r.reason})`).join(', ') || 'no venues available'
    }`;
  }

  const lines = plan.legs.map(
    (leg) =>
      `  ${formatAmount(leg.amount)} @ ${formatAmount(leg.price)} on ${leg.venueId}` +
      ` (${leg.feeBps} bps → ${formatAmount(leg.effectivePrice)} effective)`,
  );

  if (plan.unfilledAmount > 0n) {
    lines.push(`  ${formatAmount(plan.unfilledAmount)} unfilled — insufficient depth`);
  }

  return (
    `${plan.side} ${formatAmount(plan.routedAmount)} ${plan.symbol} across ${plan.legs.length} venue(s)\n` +
    lines.join('\n') +
    (plan.averageEffectivePrice === null ? '' : `\n  average ${formatAmount(plan.averageEffectivePrice)}`)
  );
}
