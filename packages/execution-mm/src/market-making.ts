import { type Amount, add, mulBps, sub } from '@intafaced/ledger-client';
import { allInEffectivePrice, costRefuseToRouteReason, scoreSorCost, type SorCostTerms, type VenueKind } from '@intafaced/venue-adapter';

const INTERNAL_KINDS: ReadonlySet<VenueKind> = new Set(['internal']);

export function isExternalVenueKind(kind: VenueKind): boolean {
  return !INTERNAL_KINDS.has(kind);
}

function bpsDelta(price: Amount, bps: number): Amount {
  if (!Number.isInteger(bps)) {
    throw new Error(`bps must be an integer, got ${bps}`);
  }
  if (bps === 0) return 0n;
  const mag = mulBps(price, Math.abs(bps), 'ceil');
  return bps > 0 ? mag : -mag;
}

export type MmKillReason = 'admin_kill' | 'volatility_breach' | 'inventory_breach';

export interface MmInventoryState {
  readonly position: Amount;
  readonly minPosition: Amount;
  readonly maxPosition: Amount;
}

export interface MmVolatilityState {
  readonly realizedVolBps: number | null;
  readonly maxVolBps: number;
}

export interface MmKillConfig {
  readonly adminKill: boolean;
  readonly inventory: MmInventoryState;
  readonly volatility: MmVolatilityState;
}

export interface MmKillClear {
  readonly killed: false;
}

export interface MmKillTripped {
  readonly killed: true;
  readonly reasons: readonly MmKillReason[];
  readonly detail: string;
}

export type MmKillEvaluation = MmKillClear | MmKillTripped;

export function evaluateMmKillSwitches(config: MmKillConfig): MmKillEvaluation {
  const reasons: MmKillReason[] = [];
  const details: string[] = [];

  if (config.adminKill) {
    reasons.push('admin_kill');
    details.push('admin kill-switch engaged — house MM halted');
  }

  const vol = config.volatility;
  if (vol.realizedVolBps === null || Number.isNaN(vol.realizedVolBps)) {
    reasons.push('volatility_breach');
    details.push('realizedVolBps unknown — refuse rather than assume calm');
  } else if (!Number.isInteger(vol.maxVolBps) || vol.maxVolBps < 0) {
    reasons.push('volatility_breach');
    details.push('maxVolBps owner threshold missing or invalid — refuse');
  } else if (vol.realizedVolBps > vol.maxVolBps) {
    reasons.push('volatility_breach');
    details.push(`realizedVolBps ${vol.realizedVolBps} > maxVolBps ${vol.maxVolBps}`);
  }

  const inv = config.inventory;
  if (inv.position < inv.minPosition || inv.position > inv.maxPosition) {
    reasons.push('inventory_breach');
    details.push('position outside owner inventory bands — kill before quote');
  }

  if (reasons.length === 0) return { killed: false };
  return { killed: true, reasons, detail: details.join('; ') };
}

export type MmRefuseReason =
  | 'internal_venue'
  | 'missing_mid'
  | 'missing_book'
  | 'insufficient_book'
  | 'incomplete_cost'
  | 'zero_weight'
  | 'invalid_owner_params'
  | 'crossed_quotes'
  | 'kill_switch'
  | 'missing_cost_terms'
  | 'same_venue'
  | 'hedge_not_required'
  | 'insufficient_hedge_size';

export interface MmRefusal {
  readonly ok: false;
  readonly reason: MmRefuseReason;
  readonly detail: string;
  readonly killReasons?: readonly MmKillReason[];
}

export interface MmBookDepth {
  readonly bidSize: Amount;
  readonly askSize: Amount;
}

export interface QuoteExternalMmInput {
  readonly symbol: string;
  readonly venueId: string;
  readonly kind: VenueKind;
  readonly midKind?: VenueKind;
  readonly mid: Amount | null;
  readonly book: MmBookDepth | null;
  readonly quoteSize: Amount;
  readonly halfSpreadBps: number;
  readonly inventorySkewBps: number;
  readonly costTerms: SorCostTerms;
  readonly kill: MmKillConfig;
}

export interface MmQuoteLeg {
  readonly side: 'bid' | 'ask';
  readonly price: Amount;
  readonly allIn: Amount;
  readonly size: Amount;
}

export interface MmQuoteAccepted {
  readonly ok: true;
  readonly symbol: string;
  readonly venueId: string;
  readonly kind: VenueKind;
  readonly mid: Amount;
  readonly bid: MmQuoteLeg;
  readonly ask: MmQuoteLeg;
  readonly totalCostBps: number;
  readonly halfSpreadBps: number;
  readonly inventorySkewBps: number;
}

export type QuoteExternalMmResult = MmQuoteAccepted | MmRefusal;

function scoreVenueCost(
  terms: SorCostTerms | undefined,
): { ok: true; totalCostBps: number } | { ok: false; reason: MmRefuseReason; detail: string } {
  if (!terms) {
    return {
      ok: false,
      reason: 'missing_cost_terms',
      detail: 'no SorCostTerms for venue — refuse rather than assume zeros',
    };
  }
  const scored = scoreSorCost(terms);
  if (!scored.ok) {
    const routeReason = costRefuseToRouteReason(scored.reason);
    return {
      ok: false,
      reason: routeReason === 'zero_weight' ? 'zero_weight' : 'incomplete_cost',
      detail: `${scored.reason}: ${scored.detail}`,
    };
  }
  return { ok: true, totalCostBps: scored.totalCostBps };
}

export function quoteExternalMm(input: QuoteExternalMmInput): QuoteExternalMmResult {
  if (!isExternalVenueKind(input.kind)) {
    return {
      ok: false,
      reason: 'internal_venue',
      detail: 'D26-P0-01 external-only — internal house MM (seeding/quoting our own books) remains blocked until a later owner ruling',
    };
  }

  const midKind = input.midKind ?? input.kind;
  if (!isExternalVenueKind(midKind)) {
    return {
      ok: false,
      reason: 'internal_venue',
      detail: 'D26-P0-01 / Q3 — internal book cannot be used as a live mid',
    };
  }

  const kill = evaluateMmKillSwitches(input.kill);
  if (kill.killed) {
    return {
      ok: false,
      reason: 'kill_switch',
      detail: kill.detail,
      killReasons: kill.reasons,
    };
  }

  if (input.mid === null || input.mid <= 0n) {
    return {
      ok: false,
      reason: 'missing_mid',
      detail: 'mid absent or non-positive — refuse rather than invent a price',
    };
  }

  if (input.book === null) {
    return {
      ok: false,
      reason: 'missing_book',
      detail: 'book depth absent — refuse rather than invent size',
    };
  }

  if (input.book.bidSize < input.quoteSize || input.book.askSize < input.quoteSize) {
    return {
      ok: false,
      reason: 'insufficient_book',
      detail: 'resting depth below quoteSize — depth not invented',
    };
  }

  if (!Number.isInteger(input.halfSpreadBps) || input.halfSpreadBps < 0) {
    return {
      ok: false,
      reason: 'invalid_owner_params',
      detail: 'halfSpreadBps must be a non-negative integer owner magnitude (D-S-14)',
    };
  }
  if (!Number.isInteger(input.inventorySkewBps)) {
    return {
      ok: false,
      reason: 'invalid_owner_params',
      detail: 'inventorySkewBps must be an integer owner magnitude (D-S-14)',
    };
  }
  if (input.quoteSize <= 0n) {
    return {
      ok: false,
      reason: 'invalid_owner_params',
      detail: 'quoteSize must be positive',
    };
  }

  const cost = scoreVenueCost(input.costTerms);
  if (!cost.ok) {
    return { ok: false, reason: cost.reason, detail: cost.detail };
  }

  const half = bpsDelta(input.mid, input.halfSpreadBps);
  const skew = bpsDelta(input.mid, input.inventorySkewBps);
  const bidPrice = sub(sub(input.mid, half), skew);
  const askPrice = sub(add(input.mid, half), skew);

  if (bidPrice <= 0n || askPrice <= 0n || bidPrice >= askPrice) {
    return {
      ok: false,
      reason: 'crossed_quotes',
      detail: 'spread/skew produced non-positive or crossed bid/ask — refuse',
    };
  }

  const bidAllIn = allInEffectivePrice(bidPrice, cost.totalCostBps, 'buy');
  const askAllIn = allInEffectivePrice(askPrice, cost.totalCostBps, 'sell');

  return {
    ok: true,
    symbol: input.symbol,
    venueId: input.venueId,
    kind: input.kind,
    mid: input.mid,
    bid: { side: 'bid', price: bidPrice, allIn: bidAllIn, size: input.quoteSize },
    ask: { side: 'ask', price: askPrice, allIn: askAllIn, size: input.quoteSize },
    totalCostBps: cost.totalCostBps,
    halfSpreadBps: input.halfSpreadBps,
    inventorySkewBps: input.inventorySkewBps,
  };
}

export function refuseInternalMm(detail?: string): MmRefusal {
  return {
    ok: false,
    reason: 'internal_venue',
    detail:
      detail ??
      'D26-P0-01 — internal market-making half blocked (house desk external-only for v1); trade.mm-bot seeding stays separate until ruling',
  };
}

export interface MmHedgeVenue {
  readonly venueId: string;
  readonly kind: VenueKind;
  readonly midKind?: VenueKind;
  readonly mid: Amount | null;
  readonly costTerms: SorCostTerms;
  readonly availableSize: Amount;
}

export interface PlanExternalMmHedgeInput {
  readonly symbol: string;
  readonly quoteVenueId: string;
  readonly inventory: MmInventoryState;
  readonly kill: MmKillConfig;
  readonly hedge: MmHedgeVenue;
}

export interface MmHedgePlan {
  readonly ok: true;
  readonly symbol: string;
  readonly quoteVenueId: string;
  readonly hedgeVenueId: string;
  readonly hedgeKind: VenueKind;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly mid: Amount;
  readonly allIn: Amount;
  readonly totalCostBps: number;
}

export type PlanExternalMmHedgeResult = MmHedgePlan | MmRefusal;

export function planExternalMmHedge(input: PlanExternalMmHedgeInput): PlanExternalMmHedgeResult {
  if (!isExternalVenueKind(input.hedge.kind)) {
    return {
      ok: false,
      reason: 'internal_venue',
      detail: 'D26-P0-01 external-only — hedge may not target the internal house venue',
    };
  }

  const hedgeMidKind = input.hedge.midKind ?? input.hedge.kind;
  if (!isExternalVenueKind(hedgeMidKind)) {
    return {
      ok: false,
      reason: 'internal_venue',
      detail: 'D26-P0-01 / Q3 — internal book cannot be used as a live hedge mid',
    };
  }

  if (input.hedge.venueId === input.quoteVenueId) {
    return {
      ok: false,
      reason: 'same_venue',
      detail: 'cross-venue hedge requires a distinct hedge venue',
    };
  }

  const inv = input.inventory;
  let side: 'buy' | 'sell';
  let amount: Amount;

  if (inv.position > inv.maxPosition) {
    side = 'sell';
    amount = inv.position - inv.maxPosition;
  } else if (inv.position < inv.minPosition) {
    side = 'buy';
    amount = inv.minPosition - inv.position;
  } else {
    return {
      ok: false,
      reason: 'hedge_not_required',
      detail: 'position inside owner inventory bands — no hedge sized',
    };
  }

  const kill = evaluateMmKillSwitches({
    adminKill: input.kill.adminKill,
    volatility: input.kill.volatility,
    inventory: input.inventory,
  });
  if (kill.killed) {
    const reasons = kill.reasons.filter((r) => r !== 'inventory_breach');
    if (reasons.length > 0) {
      return {
        ok: false,
        reason: 'kill_switch',
        detail: kill.detail,
        killReasons: reasons,
      };
    }
  }

  if (input.hedge.mid === null || input.hedge.mid <= 0n) {
    return {
      ok: false,
      reason: 'missing_mid',
      detail: 'hedge venue mid absent — refuse rather than invent',
    };
  }

  if (input.hedge.availableSize < amount) {
    return {
      ok: false,
      reason: 'insufficient_hedge_size',
      detail: 'hedge venue depth below required excess — depth not invented',
    };
  }

  const cost = scoreVenueCost(input.hedge.costTerms);
  if (!cost.ok) {
    return { ok: false, reason: cost.reason, detail: cost.detail };
  }

  const allIn = allInEffectivePrice(input.hedge.mid, cost.totalCostBps, side);

  return {
    ok: true,
    symbol: input.symbol,
    quoteVenueId: input.quoteVenueId,
    hedgeVenueId: input.hedge.venueId,
    hedgeKind: input.hedge.kind,
    side,
    amount,
    mid: input.hedge.mid,
    allIn,
    totalCostBps: cost.totalCostBps,
  };
}
