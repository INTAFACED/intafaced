import { z } from 'zod';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import {
  asOf,
  venueBestPricesReadSchema,
  venueHistoryPageSchema,
  venueOrderSchema,
  type VenueOrder,
} from '@intafaced/contracts/trade-venue-door';
import { chartOwnerValuesSchema } from '@intafaced/contracts/customer-screens-charts-owner-values';
import { marginSummarySchema } from '@intafaced/contracts/trade-futures-room';
import { marginModesSchema, type MarginModes } from '@intafaced/contracts/trade-margin-modes';
import { ok, refused, type RedesignContext, type RedesignRoute } from './route.js';

/**
 * Order checks, recent orders and margin (intafaced#14376), answered from svc-trade's venue door and futures reads.
 * Every read is a GET: nothing here previews, prepares, signs or places an order. `{x}` account ids are answered for
 * the signed-in caller; the account number is the caller's own user id (`identity.me`).
 */

/** One `/venue/markets` row: only what is read here. */
const venueMarket = z.object({ symbol: z.string(), kind: z.enum(['spot', 'perpetual']), quoteAsset: z.string() }).passthrough();
type Market = z.output<typeof venueMarket>;
const venueMarkets = asOf(z.array(venueMarket));

/** `/venue/status`: only whether the door is on and the venue answers. */
const venueStatus = z.object({ enabled: z.boolean(), available: z.boolean().optional() }).passthrough();

/** Basis points as a fraction (`"50"` -> `"0.005"`), on the decimal string: never through a `number`. */
export function bpsAsFraction(bps: string): string {
  const [whole = '0', part = ''] = bps.split('.');
  const digits = whole.padStart(5, '0');
  const head = digits.slice(0, -4).replace(/^0+(?=\d)/, '');
  const tail = (digits.slice(-4) + part).replace(/0+$/, '');
  return tail === '' ? head : `${head}.${tail}`;
}

/** The caller's trading wallet: `?owner=` when the front end names it, else the caller's own INTAFACED-made wallet. */
async function ownerOf(ctx: RedesignContext) {
  if (ctx.query.owner) return { ok: true as const, data: ctx.query.owner.toLowerCase() };
  const r = await ctx.inner.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined);
  if (!r.ok) return r;
  return { ok: true as const, data: r.data.wallet?.address.toLowerCase() ?? null };
}

/** The owner's market price protection, read on one listed spot market (the cap is one value for every market). */
async function slippageCapBps(ctx: RedesignContext, markets: readonly Market[]) {
  const market = markets.find((m) => m.symbol === ctx.query.symbol) ?? markets.find((m) => m.kind === 'spot') ?? markets[0];
  if (!market) return { ok: true as const, data: null };
  const r = await ctx.inner.rest('/venue/best-prices', venueBestPricesReadSchema, { symbol: market.symbol });
  if (!r.ok) return r;
  return { ok: true as const, data: r.data.slippageCapBps.known ? r.data.slippageCapBps.value : null };
}

async function presubmitData(ctx: RedesignContext) {
  const [status, owner] = await Promise.all([
    ctx.inner.rest('/venue/status', venueStatus),
    ctx.inner.rest('/charts/owner-values', chartOwnerValuesSchema),
  ]);
  if (!status.ok) return refused(status);
  if (!owner.ok) return refused(owner);
  const trading = status.data.enabled && status.data.available === true;
  let cap: string | null = null;
  if (trading) {
    const markets = await ctx.inner.rest('/venue/markets', venueMarkets);
    if (!markets.ok) return refused(markets);
    const read = await slippageCapBps(ctx, markets.data.value);
    if (!read.ok) return refused(read);
    cap = read.data;
  }
  const band = owner.data.orderProtectionBps;
  // Our venue has no pattern-day-trade rule: no side or session carries a day-trade limit.
  const noDayTrade = { extended: null, regular: null };
  return ok({
    day_trade: { buy: noDayTrade, sell: noDayTrade, buy_close: noDayTrade, sell_open: noDayTrade },
    // Our order check flags no position for slippage risk (no option assignment or position-leg check exists).
    slippage_risk: { option_assignments: [], long_positions: [], position_legs: [] },
    // The suitability quiz gates no order (owner decision 2026-10-27, services/svc-trade/src/futures/derivatives-eligibility.ts).
    should_trigger_suitability_check: false,
    // The owner's chart order band (how far from the last price before the person confirms); blank, none is sent.
    threshold_servars: band === null ? {} : { extremely_marketable_limit_order_last_trade_percent: bpsAsFraction(String(band)) },
    // The owner's market price protection, which bounds a market order's worst price; blank stays blank (null).
    withhold_percentage_for_immediate_share_based_market_buy: cap === null ? null : bpsAsFraction(cap),
    // The venue trades around the clock with no sessions: a session is off only when the venue door is off or down.
    sessions_kill_switch_servars: { all_day_trading_session_kill_switch: !trading, extended_hours_session_kill_switch: !trading },
    should_check_limit_price_outside_priceband: band !== null,
    // No separate short-selling switch: selling is off only when trading is.
    short_selling_killswitch_servar: !trading,
    // Our venue lists no equities.
    equity_oco_killswitch: null,
  });
}

// Our venue's orders carry no expiry: a GTC order rests until filled or cancelled, so there is no date to compute.
async function calculateExpiration(ctx: RedesignContext) {
  const me = await ctx.inner.call(IDENTITY_ME, undefined);
  if (!me.ok) return refused(me);
  return ok({ gtc_expire_datetime: null });
}

function recentOrder(
  { order: o, placedAt }: { order: VenueOrder; placedAt: string },
  open: ReadonlySet<string>,
  markets: ReadonlyMap<string, Market>,
) {
  const market = markets.get(o.symbol);
  const id = o.venueOrderId ?? o.venueClientOrderId;
  return {
    id,
    // Every market on our venue is a crypto pair; its kind is the venue's own (spot or perpetual).
    assetType: market?.kind ?? null,
    symbol: o.symbol,
    type: o.type,
    submittedAt: placedAt,
    quantity: o.amount,
    limitPrice: { amount: o.price, currency_code: market?.quoteAsset ?? null },
    timeInForce: o.timeInForce,
    filledQuantity: o.filled,
    equityOrder: { side: o.side },
    cancellable: id !== null && open.has(id),
    derivedState: o.status,
    placedBy: o.origin ?? null,
  };
}

async function recentOrders(ctx: RedesignContext) {
  const owner = await ownerOf(ctx);
  if (!owner.ok) return refused(owner);
  // No trading wallet: no venue account, so no orders.
  if (owner.data === null) return ok({ results: [], failedAssetTypes: [] });
  const [history, open, markets] = await Promise.all([
    ctx.inner.rest('/venue/orders/history', venueHistoryPageSchema, { owner: owner.data }),
    ctx.inner.rest('/venue/orders/open', asOf(z.array(venueOrderSchema)), { owner: owner.data }),
    ctx.inner.rest('/venue/markets', venueMarkets),
  ]);
  if (!history.ok) return refused(history);
  if (!open.ok) return refused(open);
  if (!markets.ok) return refused(markets);
  const openIds = new Set(open.data.value.flatMap((o) => [o.venueOrderId, o.venueClientOrderId].filter((x): x is string => x !== null)));
  const bySymbol = new Map(markets.data.value.map((m) => [m.symbol, m] as const));
  return ok({
    results: history.data.orders.map((row) => recentOrder(row, openIds, bySymbol)),
    // Every read answered, so no asset type failed.
    failedAssetTypes: [],
  });
}

async function intradayBuyingPowerState(ctx: RedesignContext) {
  const [me, summary] = await Promise.all([
    ctx.inner.call(IDENTITY_ME, undefined),
    ctx.inner.rest('/futures/margin-summary', marginSummarySchema, ctx.query.asset ? { asset: ctx.query.asset } : {}),
  ]);
  if (!me.ok) return refused(me);
  if (!summary.ok) return refused(summary);
  return ok({ accountNumber: me.data.userId, intradayBuyingPowerState: summary.data });
}

// The stored answer is an empty object; a buying-power impact needs an order, which only the venue's POST preview reads.
async function buyingPowerImpact(ctx: RedesignContext) {
  const me = await ctx.inner.call(IDENTITY_ME, undefined);
  if (!me.ok) return refused(me);
  return ok({});
}

function eligibilityItems(modes: MarginModes) {
  return modes.modes.map((m) => ({ passed: m.offered, item_type: m.mode, error_message: m.reason, margin_upgrade_blocked: m.code }));
}

async function eligibility(ctx: RedesignContext) {
  const [me, modes] = await Promise.all([
    ctx.inner.call(IDENTITY_ME, undefined),
    ctx.inner.rest('/futures/margin-modes', marginModesSchema),
  ]);
  if (!me.ok) return refused(me);
  if (!modes.ok) return refused(modes);
  const offered = modes.data.modes.some((m) => m.offered);
  return ok({
    account_number: me.data.userId,
    items: eligibilityItems(modes.data),
    // Each mode carries its own refusal in `items`; the account is blocked only when no mode is offered.
    margin_upgrade_blocked: offered ? null : (modes.data.modes[0]?.code ?? null),
    // Our venue has no minimum-equity check for margin.
    skip_min_2k_equity_check: true,
    failed_eligibility_check: offered ? null : (modes.data.modes[0]?.mode ?? null),
  });
}

// There is no margin upgrade on our venue: each margin mode is offered or refused by itself (`/futures/margin-modes`).
async function upgradeRestrictions(ctx: RedesignContext) {
  const [me, modes] = await Promise.all([
    ctx.inner.call(IDENTITY_ME, undefined),
    ctx.inner.rest('/futures/margin-modes', marginModesSchema),
  ]);
  if (!me.ok) return refused(me);
  if (!modes.ok) return refused(modes);
  const offered = modes.data.modes.filter((m) => m.offered).map((m) => m.mode);
  const refusedModes = modes.data.modes.filter((m) => !m.offered).map((m) => `${m.mode} (${m.reason ?? m.code ?? 'not offered'})`);
  const detail = [
    'INTAFACED has no margin upgrade.',
    `Margin modes offered: ${offered.length ? offered.join(', ') : 'none'}.`,
    ...(refusedModes.length ? [`Not offered: ${refusedModes.join('; ')}.`] : []),
  ].join(' ');
  return { status: 400, body: { detail } };
}

export const ORDER_MARGIN_ROUTES: readonly RedesignRoute[] = [
  { key: 'GET /orders/order_checks/presubmit_data', answer: presubmitData },
  { key: 'GET /orders/calculate_expiration', answer: calculateExpiration },
  { key: 'GET /orderbus/ws/orders/recent', answer: recentOrders },
  { key: 'GET /sms/margin/{x}/intraday_buying_power_state', answer: intradayBuyingPowerState },
  { key: 'GET /sms/margin/{x}/buying_power_impact', answer: buyingPowerImpact },
  { key: 'GET /margin/{x}/eligibility', answer: eligibility },
  { key: 'GET /margin/{x}/upgrade_restrictions', answer: upgradeRestrictions },
];
