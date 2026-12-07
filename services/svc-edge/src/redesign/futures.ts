import { z } from 'zod';
import { formatAmount, parseUnboundedAmount, sub } from '@intafaced/ledger-client/money';
import { marginSummarySchema, type MarginSummary } from '@intafaced/contracts/trade-futures-room';
import { asOf, venueEligibleSchema, venueMarketSchema, type VenueMarket } from '@intafaced/contracts/trade-venue-door';
import { ok, refused, type RedesignContext, type RedesignRoute } from './route.js';

/**
 * The redesign's futures routes (intafaced#14377), answered from our perpetuals: the venue door's markets and eligibility
 * (`/api/v1/venue/...`, as the desk reads them) and svc-trade's futures margin summary (`/api/v1/futures/margin-summary`,
 * as the Futures room reads it). Every figure is the owning service's own; a refusal is answered as it came.
 */

const venueMarkets = asOf(z.array(venueMarketSchema));
/** The outcome markets svc-trade lists (`/api/v1/outcomes/markets`): only how many we read. */
const outcomeMarkets = z.array(z.object({}).passthrough());

const known = <T>(v: { known: true; value: T } | { known: false } | undefined): T | null => (v && v.known ? v.value : null);

async function perpetuals(ctx: RedesignContext) {
  const r = await ctx.inner.rest('/venue/markets', venueMarkets);
  if (!r.ok) return r;
  return { ok: true as const, venueId: r.data.venueId, markets: r.data.value.filter((m) => m.kind === 'perpetual') };
}

/** A market with no session of its own trades around the clock: our perpetuals never close (a venue fact). */
function hours(m: VenueMarket) {
  const session = known(m.session);
  return {
    alwaysOpen: session === null,
    tradingHours: known(m.tradingHours),
    session: session && { state: session.state, homeMarket: session.homeMarket, reopensAt: session.reopensAt },
  };
}

function tradability(m: VenueMarket): string {
  const routable = (m.listing?.routing ?? 'show') === 'show';
  return routable && (m.status === 'trading' || m.status === 'limit_only') ? 'tradable' : 'untradable';
}

/** a - b on two decimal strings, exact (the ledger's money parsing). */
export function decimalSub(a: string, b: string): string {
  return formatAmount(sub(parseUnboundedAmount(a), parseUnboundedAmount(b)));
}

/** The redesign asks per contract; ours is one contract per perpetual, so a contract's id is the perpetual's symbol. */
function contract(m: VenueMarket) {
  return {
    id: m.symbol,
    productId: m.symbol,
    symbol: m.symbol,
    displaySymbol: m.symbol,
    description: `${m.baseAsset} perpetual`,
    multiplier: known(m.contractSize),
    // A perpetual never expires: no expiry date exists to give.
    perpetual: true,
    expirationMmy: null,
    expiration: null,
    tradability: tradability(m),
    state: m.status ?? null,
  };
}

function product(m: VenueMarket, venueId: string) {
  const h = hours(m);
  return {
    id: m.symbol,
    combinedCommodityId: null,
    symbol: m.symbol,
    displaySymbol: m.symbol,
    description: `${m.baseAsset} perpetual`,
    country: null,
    exchange: venueId,
    currency: m.quoteAsset,
    futureSubType: 'perpetual',
    underlyingAsset: m.baseAsset,
    delivery: null,
    isStandardized: null,
    priceIncrements: m.tickSize,
    activeFuturesContractId: m.symbol,
    longDescription: null,
    simpleName: m.baseAsset,
    tradingHoursInfo: { alwaysOpen: h.alwaysOpen, tooltip_markdown: h.tradingHours, session: h.session },
    settlementStartTime: null,
    searchRank: null,
    acdProductGroup: null,
  };
}

/** The redesign names a contract by `contractId`, `productId` or `symbol`; none named is every perpetual. */
function wanted(ctx: RedesignContext, m: VenueMarket): boolean {
  const asked = ctx.query.contractId ?? ctx.query.productId ?? ctx.query.symbol;
  return asked === undefined || asked === m.symbol;
}

const buyingPower = (s: MarginSummary) => ({
  buying_power: s.buyingPower,
  futures_buying_power: s.buyingPower,
  futures_equity: s.equity,
  futures_margin_requirement: s.totalInitialMargin,
  // Our perpetuals are swaps, held in the same futures account: one set of figures.
  swaps_buying_power: s.buyingPower,
  swaps_trade_balance: s.available,
  swaps_margin_requirement: s.totalInitialMargin,
  // Equity less the margin held: the positions' unrealised profit or loss.
  swaps_market_value: s.equity !== null && s.usedMargin !== null ? decimalSub(s.equity, s.usedMargin) : null,
  manually_transferable_to_predict: null,
  manually_transferable_from_predict: null,
  manually_transferable_to_cftc_30_7: null,
  manually_transferable_from_cftc_30_7: null,
  perps_trade_balance: null,
  perps_acd_buying_power: null,
  asset: s.asset,
  missing: s.missing,
});

export const FUTURES_ROUTES: readonly RedesignRoute[] = [
  {
    key: 'GET /books/v1/futures_account_eligibility/{x}',
    // The caller's own eligibility for our perpetuals, whatever account id the path names.
    async answer(ctx) {
      const r = await ctx.inner.rest('/venue/eligible-instruments', asOf(venueEligibleSchema));
      if (!r.ok) return refused(r);
      const e = r.data.value;
      return ok({
        status: e.instruments.length > 0 ? 'eligible' : 'ineligible',
        level: e.level,
        reason: e.reason,
        instruments: e.instruments.map((i) => i.symbol),
      });
    },
  },
  {
    key: 'GET /futures/{x}/futures_buying_power',
    async answer(ctx) {
      const r = await ctx.inner.rest(
        '/futures/margin-summary',
        marginSummarySchema,
        ctx.query.asset ? { asset: ctx.query.asset } : undefined,
      );
      return r.ok ? ok(buyingPower(r.data)) : refused(r);
    },
  },
  {
    key: 'GET /mktdata/v1/futures/contracts',
    async answer(ctx) {
      const r = await perpetuals(ctx);
      return r.ok ? ok({ results: r.markets.filter((m) => wanted(ctx, m)).map(contract), next: null, previous: null }) : refused(r);
    },
  },
  {
    key: 'GET /mktdata/v1/futures/products',
    async answer(ctx) {
      const r = await perpetuals(ctx);
      return r.ok
        ? ok({ results: r.markets.filter((m) => wanted(ctx, m)).map((m) => product(m, r.venueId)), next: null, previous: null })
        : refused(r);
    },
  },
  {
    key: 'GET /mktdata/v1/futures/margin_requirement',
    async answer(ctx) {
      const r = await perpetuals(ctx);
      if (!r.ok) return refused(r);
      return ok({
        results: r.markets
          .filter((m) => wanted(ctx, m))
          .map((m) => ({
            contractId: m.symbol,
            symbol: m.symbol,
            maxLeverageBps: m.maxLeverageBps,
            maintenanceMarginRate: known(m.maintenanceMarginRate),
            marginTiers: known(m.marginTiers),
            marginModes: m.marginModes,
          })),
      });
    },
  },
  {
    key: 'GET /mktdata/v1/futures/trading_sessions/{x}/{x}',
    async answer(ctx) {
      const [contractId = '', date = ''] = ctx.params;
      const r = await perpetuals(ctx);
      if (!r.ok) return refused(r);
      const m = r.markets.find((p) => p.symbol === contractId);
      if (!m) return { status: 404, body: { code: 'edge.redesign_unknown_contract', error: `${contractId} is not a perpetual we list.` } };
      return ok({ contractId: m.symbol, date, ...hours(m) });
    },
  },
  {
    key: 'GET /ws/account/futures',
    async answer(ctx) {
      const [summary, outcomes] = await Promise.all([
        ctx.inner.rest('/futures/margin-summary', marginSummarySchema),
        ctx.inner.rest('/outcomes/markets', outcomeMarkets),
      ]);
      if (!summary.ok) return refused(summary);
      if (!outcomes.ok) return refused(outcomes);
      return ok({
        hasFuturesPosition: summary.data.positions > 0,
        // With no outcome market listed, nobody can hold an event contract; with one, we have no read of holdings yet.
        hasEventContractPosition: outcomes.data.length === 0 ? false : null,
      });
    },
  },
];
