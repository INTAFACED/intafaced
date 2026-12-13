import { type Amount, add, mulBps, sub } from '@intafaced/ledger-client';
import { isGraded, type MarketDataAdapter, type RestLatencyGrade, type VenueLatencyGrade } from '@intafaced/venue-contracts';
import { routingWeightFromCapture, type CaptureRoutingRecord } from './fabric/capture-routing.js';
import { measuredLatencyMs, routingWeightFromGrade } from './fabric/latency.js';

export interface SorCostTerms {
  readonly feeBps: number | null;
  readonly expectedImpactBps: number | null;
  readonly transferCostBps: number | null;
  readonly latencyGrade: RestLatencyGrade | null;
  readonly capture?: CaptureRoutingRecord | null;
}

export type SorStaticCostTerms = Omit<SorCostTerms, 'latencyGrade'>;

export function sorCostTermsFromAdapter(adapter: MarketDataAdapter, costs: SorStaticCostTerms, now: Date = new Date()): SorCostTerms {
  return {
    ...costs,
    latencyGrade: adapter.latencyGrade?.(now) ?? null,
  };
}

export function liveLatencyScoreMs(grade: VenueLatencyGrade | null): number | null {
  if (grade === null) return null;
  return measuredLatencyMs(grade);
}

export type CostModelRefuseReason =
  'missing_fee' | 'missing_impact' | 'missing_transfer' | 'unscored_latency' | 'capture_hole' | 'negative_term';

export interface CostModelAccepted {
  readonly ok: true;
  readonly routingWeight: 1;
  readonly feeBps: number;
  readonly expectedImpactBps: number;
  readonly transferCostBps: number;
  readonly totalCostBps: number;
}

export interface CostModelRefused {
  readonly ok: false;
  readonly routingWeight: 0;
  readonly reason: CostModelRefuseReason;
  readonly detail: string;
}

export type CostModelScore = CostModelAccepted | CostModelRefused;

function isMissingBps(value: number | null): value is null {
  return value === null || Number.isNaN(value);
}

export function scoreSorCost(terms: SorCostTerms): CostModelScore {
  if (terms.capture != null && routingWeightFromCapture(terms.capture) === 0) {
    const hole = terms.capture;
    const detail =
      hole.kind === 'hole'
        ? (hole.detail ?? `capture hole (${hole.reason}) — D-S-18 forbids routing on absent books`)
        : 'capture absence — D-S-18 forbids routing on absent books';
    return {
      ok: false,
      routingWeight: 0,
      reason: 'capture_hole',
      detail,
    };
  }

  if (
    terms.latencyGrade === null ||
    !isGraded(terms.latencyGrade) ||
    routingWeightFromGrade(terms.latencyGrade) === 0 ||
    liveLatencyScoreMs(terms.latencyGrade) === null
  ) {
    return {
      ok: false,
      routingWeight: 0,
      reason: 'unscored_latency',
      detail: 'latency grade absent or unscored — D-S-18 forbids routing weight',
    };
  }

  if (isMissingBps(terms.feeBps)) {
    return { ok: false, routingWeight: 0, reason: 'missing_fee', detail: 'feeBps unknown — refuse rather than assume 0' };
  }
  if (isMissingBps(terms.expectedImpactBps)) {
    return {
      ok: false,
      routingWeight: 0,
      reason: 'missing_impact',
      detail: 'expectedImpactBps unknown — refuse rather than assume 0',
    };
  }
  if (isMissingBps(terms.transferCostBps)) {
    return {
      ok: false,
      routingWeight: 0,
      reason: 'missing_transfer',
      detail: 'transferCostBps unknown — refuse rather than assume 0',
    };
  }

  if (terms.feeBps < 0 || terms.expectedImpactBps < 0 || terms.transferCostBps < 0) {
    return { ok: false, routingWeight: 0, reason: 'negative_term', detail: 'cost terms must be non-negative bps' };
  }

  return {
    ok: true,
    routingWeight: 1,
    feeBps: terms.feeBps,
    expectedImpactBps: terms.expectedImpactBps,
    transferCostBps: terms.transferCostBps,
    totalCostBps: terms.feeBps + terms.expectedImpactBps + terms.transferCostBps,
  };
}

export function allInEffectivePrice(price: Amount, totalCostBps: number, side: 'buy' | 'sell'): Amount {
  const cost = mulBps(price, totalCostBps, 'ceil');
  return side === 'buy' ? add(price, cost) : sub(price, cost);
}

export function costRefuseToRouteReason(reason: CostModelRefuseReason): 'incomplete_cost' | 'zero_weight' {
  return reason === 'unscored_latency' || reason === 'capture_hole' ? 'zero_weight' : 'incomplete_cost';
}
