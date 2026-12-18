import { type Amount, sub } from '@intafaced/ledger-client';
import { allInEffectivePrice, costRefuseToRouteReason, scoreSorCost, type SorCostTerms, type VenueKind } from '@intafaced/venue-adapter';

export const CROSS_EXCHANGE_DEFAULT_SPREAD_BPS: null = null;

export const CROSS_EXCHANGE_DEFAULT_MID: null = null;

export const HOUSE_ARB_PREFERENCE_BPS: null = null;

const INTERNAL_KINDS: ReadonlySet<VenueKind> = new Set(['internal']);

export function isExternalVenueKind(kind: VenueKind): boolean {
  return !INTERNAL_KINDS.has(kind);
}

export function isCrossRailPair(a: VenueKind, b: VenueKind): boolean {
  const dexLike = (k: VenueKind) => k === 'external-dex' || k === 'amm';
  const cexLike = (k: VenueKind) => k === 'external-cex' || k === 'otc';
  return (dexLike(a) && cexLike(b)) || (cexLike(a) && dexLike(b));
}

export interface ArbVenueQuote {
  readonly venueId: string;
  readonly kind: VenueKind;
  readonly price: Amount | null;
  readonly amount: Amount;
  readonly asOfMs: number | null;
}

export interface ArbInventory {
  readonly prePositionedByVenue: Readonly<Record<string, boolean>>;
}

export type ArbRefuseReason =
  | 'internal_venue'
  | 'incomplete_cost'
  | 'zero_weight'
  | 'bridge_fantasy'
  | 'inventory_missing'
  | 'missing_cost_terms'
  | 'same_venue'
  | 'no_edge'
  | 'insufficient_size'
  | 'missing_quote'
  | 'stale_quote';

export interface ArbRefusal {
  readonly ok: false;
  readonly buyVenueId: string;
  readonly sellVenueId: string;
  readonly reason: ArbRefuseReason;
  readonly detail: string;
}

export interface ArbOpportunity {
  readonly ok: true;
  readonly symbol: string;
  readonly buyVenueId: string;
  readonly sellVenueId: string;
  readonly buyKind: VenueKind;
  readonly sellKind: VenueKind;
  readonly amount: Amount;
  readonly buyAllIn: Amount;
  readonly sellAllIn: Amount;
  readonly edgePerUnit: Amount;
  readonly buyCostBps: number;
  readonly sellCostBps: number;
}

export type ArbScanItem = ArbOpportunity | ArbRefusal;

export interface ScanExternalArbInput {
  readonly symbol: string;
  readonly amount: Amount;
  readonly quotes: readonly ArbVenueQuote[];
  readonly costTermsByVenue: Readonly<Record<string, SorCostTerms>>;
  readonly inventory: ArbInventory;
  readonly nowMs: number;
  readonly maxQuoteAgeMs: number | null;
}

export interface ScanExternalArbResult {
  readonly symbol: string;
  readonly opportunities: readonly ArbOpportunity[];
  readonly refused: readonly ArbRefusal[];
}

function inventoryReady(inventory: ArbInventory, venueId: string): boolean {
  return inventory.prePositionedByVenue[venueId] === true;
}

function scoreVenue(
  venueId: string,
  costTermsByVenue: Readonly<Record<string, SorCostTerms>>,
): { ok: true; totalCostBps: number } | { ok: false; reason: ArbRefuseReason; detail: string } {
  const terms = costTermsByVenue[venueId];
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

function skipRefusal(venueId: string, reason: ArbRefuseReason, detail: string): ArbRefusal {
  return { ok: false, buyVenueId: venueId, sellVenueId: venueId, reason, detail };
}

export function isHouseBookKind(kind: VenueKind): boolean {
  return INTERNAL_KINDS.has(kind);
}

function quoteUsable(
  quote: ArbVenueQuote,
  nowMs: number,
  maxQuoteAgeMs: number | null,
): { ok: true; price: Amount } | { ok: false; reason: ArbRefuseReason; detail: string } {
  if (quote.price === null) {
    return {
      ok: false,
      reason: 'missing_quote',
      detail: 'quote price missing — mid/spread not invented',
    };
  }
  if (quote.price <= 0n) {
    return {
      ok: false,
      reason: 'missing_quote',
      detail: 'quote price non-positive — mid not invented',
    };
  }
  if (quote.asOfMs === null || !Number.isFinite(quote.asOfMs)) {
    return {
      ok: false,
      reason: 'missing_quote',
      detail: 'quote asOf missing — not treated as live',
    };
  }
  if (maxQuoteAgeMs === null || !Number.isInteger(maxQuoteAgeMs) || maxQuoteAgeMs < 0) {
    return {
      ok: false,
      reason: 'stale_quote',
      detail: 'maxQuoteAgeMs unset — freshness window not invented',
    };
  }
  if (!Number.isFinite(nowMs)) {
    return {
      ok: false,
      reason: 'stale_quote',
      detail: 'nowMs missing — clock not invented',
    };
  }
  if (nowMs < quote.asOfMs) {
    return {
      ok: false,
      reason: 'stale_quote',
      detail: 'quote asOf is in the future of caller clock — refused',
    };
  }
  if (nowMs - quote.asOfMs > maxQuoteAgeMs) {
    return {
      ok: false,
      reason: 'stale_quote',
      detail: 'quote older than owner maxQuoteAgeMs — spread not invented from stale book',
    };
  }
  return { ok: true, price: quote.price };
}

export function scanExternalCrossExchangeArb(input: ScanExternalArbInput): ScanExternalArbResult {
  const opportunities: ArbOpportunity[] = [];
  const refused: ArbRefusal[] = [];

  const pairable: ArbVenueQuote[] = [];
  for (const quote of input.quotes) {
    if (isHouseBookKind(quote.kind) || !isExternalVenueKind(quote.kind)) {
      refused.push(skipRefusal(quote.venueId, 'internal_venue', 'D26-P0-01 external-only — house/internal book skipped, not paired'));
      continue;
    }
    const usable = quoteUsable(quote, input.nowMs, input.maxQuoteAgeMs);
    if (!usable.ok) {
      refused.push(skipRefusal(quote.venueId, usable.reason, usable.detail));
      continue;
    }
    pairable.push(quote);
  }

  const quotes = pairable;
  for (let i = 0; i < quotes.length; i++) {
    for (let j = 0; j < quotes.length; j++) {
      if (i === j) continue;
      const buyQ = quotes[i]!;
      const sellQ = quotes[j]!;

      if (buyQ.venueId === sellQ.venueId) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'same_venue',
          detail: 'arb requires distinct venues',
        });
        continue;
      }

      if (!isExternalVenueKind(buyQ.kind) || !isExternalVenueKind(sellQ.kind)) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'internal_venue',
          detail: 'D26-P0-01 external-only — internal house venue legs refused',
        });
        continue;
      }

      const buyScore = scoreVenue(buyQ.venueId, input.costTermsByVenue);
      if (!buyScore.ok) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: buyScore.reason,
          detail: `buy leg: ${buyScore.detail}`,
        });
        continue;
      }
      const sellScore = scoreVenue(sellQ.venueId, input.costTermsByVenue);
      if (!sellScore.ok) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: sellScore.reason,
          detail: `sell leg: ${sellScore.detail}`,
        });
        continue;
      }

      const buyReady = inventoryReady(input.inventory, buyQ.venueId);
      const sellReady = inventoryReady(input.inventory, sellQ.venueId);
      if (!buyReady || !sellReady) {
        const crossRail = isCrossRailPair(buyQ.kind, sellQ.kind);
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: crossRail ? 'bridge_fantasy' : 'inventory_missing',
          detail: crossRail
            ? 'DEX↔CEX (or cross-rail) without pre-positioned inventory both sides — §28:772 refuse, not size'
            : 'pre-positioned inventory required on both venues — refuse rather than imply a transfer',
        });
        continue;
      }

      if (input.amount <= 0n) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'insufficient_size',
          detail: 'contemplated amount is not strictly positive — size not invented',
        });
        continue;
      }

      if (buyQ.amount < input.amount || sellQ.amount < input.amount) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'insufficient_size',
          detail: 'quoted size below contemplated amount — depth not invented',
        });
        continue;
      }

      const buyPrice = buyQ.price;
      const sellPrice = sellQ.price;
      if (buyPrice === null || sellPrice === null || buyPrice <= 0n || sellPrice <= 0n) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'missing_quote',
          detail: 'pair reached scoring with a null or non-positive price — mid not invented',
        });
        continue;
      }

      const houseThumb: number | null = HOUSE_ARB_PREFERENCE_BPS;
      if (houseThumb !== null) {
        throw new Error('house arb preference is forbidden — do not prefer internal books');
      }
      const defaultMidPin: Amount | null = CROSS_EXCHANGE_DEFAULT_MID;
      if (defaultMidPin !== null) {
        throw new Error('cross-exchange default mid is forbidden — do not invent');
      }
      const inventedSpreadBps: number | null = CROSS_EXCHANGE_DEFAULT_SPREAD_BPS;
      if (inventedSpreadBps !== null) {
        throw new Error('cross-exchange default spread is forbidden — do not invent');
      }
      const rawSpread = sub(sellPrice, buyPrice);
      if (rawSpread <= 0n) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'no_edge',
          detail: 'quoted sell ≤ quoted buy — default spread not invented',
        });
        continue;
      }

      const buyAllIn = allInEffectivePrice(buyPrice, buyScore.totalCostBps, 'buy');
      const sellAllIn = allInEffectivePrice(sellPrice, sellScore.totalCostBps, 'sell');
      const edgePerUnit = sub(sellAllIn, buyAllIn);

      if (edgePerUnit <= 0n) {
        refused.push({
          ok: false,
          buyVenueId: buyQ.venueId,
          sellVenueId: sellQ.venueId,
          reason: 'no_edge',
          detail: 'all-in sell ≤ all-in buy after fee+impact+transfer — no opportunity',
        });
        continue;
      }

      opportunities.push({
        ok: true,
        symbol: input.symbol,
        buyVenueId: buyQ.venueId,
        sellVenueId: sellQ.venueId,
        buyKind: buyQ.kind,
        sellKind: sellQ.kind,
        amount: input.amount,
        buyAllIn,
        sellAllIn,
        edgePerUnit,
        buyCostBps: buyScore.totalCostBps,
        sellCostBps: sellScore.totalCostBps,
      });
    }
  }

  opportunities.sort((a, b) => (a.edgePerUnit === b.edgePerUnit ? 0 : a.edgePerUnit > b.edgePerUnit ? -1 : 1));

  return { symbol: input.symbol, opportunities, refused };
}
