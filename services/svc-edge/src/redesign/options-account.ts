import { z } from 'zod';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import {
  TRADE_OPTIONS_PAPER_ACCOUNT,
  TRADE_OPTIONS_PAPER_POSITIONS,
  TRADE_OPTIONS_POLICY,
} from '@intafaced/contracts/trade-options-procedures';
import { ok, refused, type RedesignContext, type RedesignRoute } from './route.js';

/**
 * The options account (intafaced#14382): positions, orders, settings and buying power, answered from svc-trade's paper
 * options book, the only options book our venue has (the live venue builds no option order). Every answer says
 * `"paper": true`. `{x}` account ids are answered for the signed-in caller: the paper book is keyed by the caller.
 */

type PaperPosition = z.output<typeof TRADE_OPTIONS_PAPER_POSITIONS.output>[number];

/** The longest page svc-trade's order and market reads give (`MAX_HISTORY`, `MAX_MARKETS` there). */
const PAGE = '500';

/** One order as `/api/v1/orders/{open,closed}` answers it (CCXT order, decimal strings): only the fields read here. */
const venueOrder = z
  .object({
    id: z.string(),
    clientOrderId: z.string().nullable(),
    datetime: z.string(),
    symbol: z.string(),
    type: z.string(),
    side: z.enum(['buy', 'sell']),
    timeInForce: z.string().nullable(),
    price: z.string().nullable(),
    amount: z.string(),
    filled: z.string(),
    remaining: z.string(),
    status: z.string(),
  })
  .passthrough();

/** One `/api/v1/markets` row: only what tells an option market from another and names its underlying. */
const listedMarket = z.object({ id: z.string(), symbol: z.string(), base: z.string(), option: z.boolean() }).passthrough();

function position(p: PaperPosition) {
  return {
    option_id: p.marketId,
    symbol: p.symbol,
    chain_symbol: p.underlying,
    option_type: p.type,
    strike_price: p.strike,
    expiration_date: p.expiry,
    type: p.side,
    quantity: p.qty,
    trade_value_multiplier: p.contractSize,
    average_price: p.avgPrice,
    cost: p.cost,
    realized: p.realized,
    mark: p.mark,
    unrealized: p.unrealized,
    settled_at: p.settledAt,
    settle_mark: p.settleMark,
    paper: true as const,
  };
}

/** A paper position is one long contract, so each open one is its own one-leg strategy. */
function aggregate(p: PaperPosition) {
  return {
    chain_symbol: p.underlying,
    strategy: `long_${p.type}`,
    direction: 'debit',
    quantity: p.qty,
    average_open_price: p.avgPrice,
    trade_value_multiplier: p.contractSize,
    legs: [
      {
        option_id: p.marketId,
        symbol: p.symbol,
        position_type: p.side,
        option_type: p.type,
        strike_price: p.strike,
        expiration_date: p.expiry,
        ratio_quantity: 1,
      },
    ],
    paper: true as const,
  };
}

const isOpen = (p: PaperPosition): boolean => p.settledAt === null && p.qty !== '0';

async function positions(ctx: RedesignContext) {
  const r = await ctx.inner.call(TRADE_OPTIONS_PAPER_POSITIONS, undefined);
  if (!r.ok) return refused(r);
  // `nonzero=true` asks for held contracts only, as the reference's own query does.
  const rows = ctx.query['nonzero'] === 'true' ? r.data.filter(isOpen) : r.data;
  return ok({ next: null, previous: null, results: rows.map(position), paper: true });
}

async function aggregatePositions(ctx: RedesignContext) {
  const r = await ctx.inner.call(TRADE_OPTIONS_PAPER_POSITIONS, undefined);
  if (!r.ok) return refused(r);
  return ok({ next: null, previous: null, results: r.data.filter(isOpen).map(aggregate), paper: true });
}

async function orders(ctx: RedesignContext) {
  const [open, closed, markets] = await Promise.all([
    ctx.inner.rest('/orders/open', z.array(venueOrder), { limit: PAGE }),
    ctx.inner.rest('/orders/closed', z.array(venueOrder), { limit: PAGE }),
    ctx.inner.rest('/markets', z.array(listedMarket), { limit: PAGE }),
  ]);
  if (!open.ok) return refused(open);
  if (!closed.ok) return refused(closed);
  if (!markets.ok) return refused(markets);
  const optionMarkets = new Map(markets.data.filter((m) => m.option).map((m) => [m.symbol, m]));
  const results = [...open.data, ...closed.data].flatMap((o) => {
    const market = optionMarkets.get(o.symbol);
    if (!market) return [];
    return [
      {
        id: o.id,
        ref_id: o.clientOrderId,
        created_at: o.datetime,
        chain_symbol: market.base,
        type: o.type,
        time_in_force: o.timeInForce,
        state: o.status,
        price: o.price,
        quantity: o.amount,
        processed_quantity: o.filled,
        pending_quantity: o.remaining,
        legs: [
          { option_id: market.id, symbol: o.symbol, side: o.side, position_effect: o.side === 'buy' ? 'open' : 'close', ratio_quantity: 1 },
        ],
        paper: true as const,
      },
    ];
  });
  return ok({ next: null, previous: null, results, paper: true });
}

async function optionSettings(ctx: RedesignContext) {
  const [me, policy] = await Promise.all([ctx.inner.call(IDENTITY_ME, undefined), ctx.inner.call(TRADE_OPTIONS_POLICY, undefined)]);
  if (!me.ok) return refused(me);
  if (!policy.ok) return refused(policy);
  // A paper order is taken until its contract's expiry instant, expiry day included, whenever paper orders are allowed.
  const onExpiry = policy.data.allowed.paperOptionsOrders;
  return ok({
    account_number: me.data.userId,
    trading_on_expiration_enabled: onExpiry,
    trading_on_expiration_state: onExpiry ? 'enabled' : 'disabled',
    // The ticket starts with a blank limit price: no default price is chosen for the caller.
    default_price: '',
    // Paper option positions are long contracts only (`side: 'long'`): nothing is ever sold short around an option event.
    short_shares_on_option_events_enabled: false,
    short_shares_settings_effective_since: null,
    paper: true,
  });
}

async function buyingPower(ctx: RedesignContext) {
  const [me, account] = await Promise.all([ctx.inner.call(IDENTITY_ME, undefined), ctx.inner.call(TRADE_OPTIONS_PAPER_ACCOUNT, undefined)]);
  if (!me.ok) return refused(me);
  if (!account.ok) return refused(account);
  const power = { amount: account.data.buyingPower, currency_code: account.data.asset };
  return ok({
    account_number: me.data.userId,
    buying_power: power,
    // Buying power is not recomputed as if an open order were replaced: no order is named here.
    order_to_replace_id: null,
    // Paper options are fully collateralised (`fullCollateralV1`) on a venue that trades 24/7: there is no intraday
    // margin, so the buying power outside the day session is the same cash less open holds.
    off_intraday_options_buying_power: power,
    paper: true,
  });
}

export const OPTIONS_ACCOUNT_ROUTES: readonly RedesignRoute[] = [
  { key: 'GET /options/positions', answer: positions },
  { key: 'GET /options/aggregate_positions', answer: aggregatePositions },
  { key: 'GET /options/aggregate_positions/strategy', answer: aggregatePositions },
  { key: 'GET /options/orders', answer: orders },
  { key: 'GET /options/option_settings/{x}', answer: optionSettings },
  { key: 'GET /accounts/{x}/options_buying_power', answer: buyingPower },
];
