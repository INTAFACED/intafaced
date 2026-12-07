import { z } from 'zod';
import { TRADE_OPTIONS_CATALOGUE, TRADE_OPTIONS_POLICY } from '@intafaced/contracts/trade-options-procedures';
import { TRADE_OPTIONS_DAY_VOLUME } from '@intafaced/contracts/trade-options-volume-procedures';
import type { InnerClient, InnerResult } from './inner.js';
import { ok, refused, type RedesignAnswer, type RedesignRoute } from './route.js';

/**
 * Option chains, contracts and their market data (intafaced#14381), answered from svc-trade's paper options book only:
 * our live venue builds no option order, so every answer says `paper: true`.
 *
 * A chain is one underlying coin: the catalogue lists contracts by underlying and has no chain id of its own, so the
 * chain's id and symbol are the underlying's symbol (`BTC`). A contract's id is its market id in svc-trade.
 */

type CatalogueRow = z.output<typeof TRADE_OPTIONS_CATALOGUE.output>['rows'][number];

/** The one page size the catalogue takes at most (`OPTIONS_CATALOGUE_LIMIT_MAX` in svc-trade). */
const PAGE = 500;
/** A bound on pages read for one answer, so a cursor that never ends cannot hold a request open. */
const MAX_PAGES = 40;

/** The fields of the public listing (`/api/v1/markets`) these answers read; the rest pass through unread. */
const listedMarket = z
  .object({
    id: z.string(),
    symbol: z.string(),
    active: z.boolean().optional(),
    orderable: z.boolean().optional(),
    assetClass: z.string().nullish(),
    contractSize: z.string().nullish(),
    precision: z.object({ price: z.string().nullish() }).passthrough().nullish(),
  })
  .passthrough();
type ListedMarket = z.output<typeof listedMarket>;

/** Every catalogue row for `underlying` (all underlyings when absent), every page read. */
async function catalogue(inner: InnerClient, underlying?: string): Promise<InnerResult<CatalogueRow[]>> {
  const rows: CatalogueRow[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await inner.call(TRADE_OPTIONS_CATALOGUE, {
      limit: PAGE,
      ...(underlying ? { underlying } : {}),
      ...(cursor ? { cursor } : {}),
    });
    if (!r.ok) return r;
    rows.push(...r.data.rows);
    if (r.data.nextCursor === null) return { ok: true, data: rows };
    cursor = r.data.nextCursor;
  }
  return {
    ok: false,
    status: 502,
    body: { code: 'edge.redesign_options_catalogue_unbounded', error: 'The options catalogue did not end.' },
  };
}

async function marketsById(inner: InnerClient): Promise<InnerResult<Map<string, ListedMarket>>> {
  const r = await inner.rest('/markets', z.array(listedMarket), { limit: String(PAGE) });
  if (!r.ok) return r;
  return { ok: true, data: new Map(r.data.map((m) => [m.id, m])) };
}

/** A comma list from the query (`ids=a,b`), empty when absent. */
const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');

const day = (iso: string): string => iso.slice(0, 10);

/** One tick for every price: the listing publishes a single price tick, so above and below it are the same. */
function minTicks(market: ListedMarket | undefined) {
  const tick = market?.precision?.price ?? null;
  return tick === null ? null : { above_tick: tick, below_tick: tick, cutoff_price: '0' };
}

/** A count (contracts, open interest), not money: our decimal string as a JSON number. */
const count = (value: string | null): number | null => (value === null ? null : Number(value));

function instrumentState(row: CatalogueRow, market: ListedMarket | undefined, now: number): string {
  if (Date.parse(row.expiry) <= now) return 'expired';
  return market?.active === true ? 'active' : 'inactive';
}

async function chains(inner: InnerClient, query: Readonly<Record<string, string>>): Promise<RedesignAnswer> {
  const ids = list(query.ids);
  const [policy, markets] = await Promise.all([inner.call(TRADE_OPTIONS_POLICY, undefined), marketsById(inner)]);
  if (!policy.ok) return refused(policy);
  if (!markets.ok) return refused(markets);
  const byUnderlying = new Map<string, CatalogueRow[]>();
  for (const underlying of ids.length ? ids : [undefined]) {
    const rows = await catalogue(inner, underlying);
    if (!rows.ok) return refused(rows);
    for (const row of rows.data) byUnderlying.set(row.underlying, [...(byUnderlying.get(row.underlying) ?? []), row]);
  }
  const results = [...byUnderlying.entries()].map(([underlying, rows]) => {
    const listed = rows.map((r) => markets.data.get(r.marketId));
    const sizes = new Set(listed.map((m) => m?.contractSize ?? null));
    const size = sizes.size === 1 ? ([...sizes][0] ?? null) : null;
    const first = listed.find((m) => m !== undefined);
    const ticks = minTicks(first);
    return {
      id: underlying,
      symbol: underlying,
      can_open_position: policy.data.allowed.paperOptionsOrders && listed.some((m) => m?.orderable === true),
      // Cash settled at the expiry fixing: no cash component beside a deliverable.
      cash_component: null,
      expiration_dates: [...new Set(rows.map((r) => day(r.expiry)))].sort(),
      trade_value_multiplier: size,
      underlying_instruments: [{ id: underlying, instrument: underlying, quantity: count(size) }],
      min_ticks: ticks,
      // No multi-leg orders on the paper book.
      min_ticks_multileg: null,
      // The venue trades around the clock: no late close and no extended hours.
      late_close_state: '',
      extended_hours_state: '',
      underlyings: [{ type: first?.assetClass ?? null, id: underlying, symbol: underlying, quantity: count(size) }],
      // Settled at the fixing at expiry, never at a session open (there is none).
      settle_on_open: false,
      // No automatic close-out before expiry.
      sellout_time_to_expiration: null,
    };
  });
  return ok({ next: null, previous: null, results, paper: true });
}

async function instruments(inner: InnerClient, query: Readonly<Record<string, string>>): Promise<RedesignAnswer> {
  const [rows, markets] = await Promise.all([catalogue(inner, query.chain_id || undefined), marketsById(inner)]);
  if (!rows.ok) return refused(rows);
  if (!markets.ok) return refused(markets);
  const ids = new Set(list(query.ids));
  const dates = new Set(list(query.expiration_dates));
  const now = Date.now();
  const results = rows.data
    .map((row) => ({ row, market: markets.data.get(row.marketId) }))
    .map(({ row, market }) => ({ row, market, state: instrumentState(row, market, now) }))
    .filter(({ row, state }) => {
      if (ids.size && !ids.has(row.marketId)) return false;
      if (dates.size && !dates.has(day(row.expiry))) return false;
      if (query.state && query.state !== state) return false;
      if (query.type && query.type !== row.type) return false;
      return true;
    })
    .map(({ row, market, state }) => {
      const tradability = market?.orderable === true ? 'tradable' : 'untradable';
      return {
        id: row.marketId,
        chain_id: row.underlying,
        chain_symbol: row.underlying,
        // The catalogue records no listing time.
        created_at: null,
        expiration_date: day(row.expiry),
        // A listed expiry is never moved.
        original_expiration_date: day(row.expiry),
        issue_date: null,
        min_ticks: minTicks(market),
        acm_tradability: tradability,
        state,
        strike_price: row.strike,
        tradability,
        trade_value_multiplier: market?.contractSize ?? null,
        type: row.type,
        updated_at: null,
        url: null,
        sellout_datetime: null,
        // The paper book holds long positions only: no short strategy.
        long_strategy_code: `${row.marketId}_long`,
        short_strategy_code: null,
        underlying_type: market?.assetClass ?? null,
        expiration_datetime: row.expiry,
        formatted_strike_price: row.strike,
        test: row.test,
      };
    });
  return ok({ next: null, previous: null, results, paper: true });
}

async function marketdata(inner: InnerClient, query: Readonly<Record<string, string>>): Promise<RedesignAnswer> {
  const [rows, markets] = await Promise.all([catalogue(inner), marketsById(inner)]);
  if (!rows.ok) return refused(rows);
  if (!markets.ok) return refused(markets);
  const ids = list(query.ids);
  const byId = new Map(rows.data.map((r) => [r.marketId, r]));
  const now = Date.now();
  const results = (ids.length ? ids.flatMap((id) => byId.get(id) ?? []) : rows.data).map((row) => {
    // The paper book marks a position at its contract's bid.
    const mark = row.bid;
    const at = row.quoteSource?.at ?? null;
    return {
      adjusted_mark_price: mark,
      adjusted_mark_price_round_down: mark,
      ask_price: row.ask,
      ask_size: null,
      bid_price: row.bid,
      bid_size: null,
      // Needs exact decimal sums, which this edge does not carry (no ledger-client here).
      break_even_price: null,
      high_price: null,
      instrument: null,
      instrument_id: row.marketId,
      last_trade_price: null,
      last_trade_size: null,
      low_price: null,
      mark_price: mark,
      open_interest: count(row.openInterest),
      // The venue never closes, so there is no previous close.
      previous_close_date: null,
      previous_close_price: null,
      updated_at: at,
      volume: count(row.volume),
      symbol: row.underlying,
      occ_symbol: row.symbol,
      state: instrumentState(row, markets.data.get(row.marketId), now),
      chance_of_profit_long: row.chanceOfProfit?.buy ?? null,
      chance_of_profit_short: row.chanceOfProfit?.sell ?? null,
      delta: row.delta,
      gamma: null,
      implied_volatility: row.iv,
      rho: null,
      theta: null,
      vega: null,
      pricing_model: null,
      high_fill_rate_buy_price: null,
      high_fill_rate_sell_price: null,
      low_fill_rate_buy_price: null,
      low_fill_rate_sell_price: null,
      latest_quote_session: '',
      reg_session: { adjusted_mark_price: mark, adjusted_mark_price_round_down: mark, mark_price: mark, mark_price_timestamp: at },
      test: row.test,
      quote_source: row.quoteSource,
      quote_reason: row.quoteReason,
    };
  });
  return ok({ results, paper: true });
}

async function chainStats(inner: InnerClient, chainId: string): Promise<RedesignAnswer> {
  const [rows, volume] = await Promise.all([catalogue(inner, chainId), inner.call(TRADE_OPTIONS_DAY_VOLUME, { asset: chainId })]);
  if (!rows.ok) return refused(rows);
  if (!volume.ok) return refused(volume);
  const now = Date.now();
  const daysToExpiration: Record<string, string> = {};
  for (const row of rows.data) {
    const days = Math.max(0, Math.floor((Date.parse(row.expiry) - now) / 86_400_000));
    daysToExpiration[day(row.expiry)] = String(days);
  }
  return ok({
    status: 'ok',
    data: {
      status: volume.data.status,
      data: {
        chain_id: chainId,
        chain_symbol: chainId,
        underlying_type: null,
        // The catalogue carries no underlying price, and no at-the-money IV or expected move is worked out here.
        underlying_price: null,
        underlying_expected_move_by_date: {},
        atm_iv_by_date: {},
        days_to_expiration_by_date: daysToExpiration,
        updated_at: volume.data.readAt,
        options_volume_24h: volume.data.status === 'known' ? volume.data.volume : null,
        options_volume_source: volume.data.source,
      },
    },
    paper: true,
  });
}

export const OPTIONS_CHAINS_ROUTES: readonly RedesignRoute[] = [
  { key: 'GET /options/chains', answer: ({ inner, query }) => chains(inner, query) },
  { key: 'GET /options/instruments', answer: ({ inner, query }) => instruments(inner, query) },
  { key: 'GET /marketdata/options', answer: ({ inner, query }) => marketdata(inner, query) },
  { key: 'GET /marketdata/options/chains/stats/v1/{x}', answer: ({ inner, params }) => chainStats(inner, params[0] ?? '') },
  {
    key: 'GET /options-product/simulated-returns/interest-rate-intervals',
    // The paper book uses no interest rate, so it has no interval to name.
    answer: async () => ok({ interestRateIntervals: [], paper: true }),
  },
  {
    key: 'GET /options/should_show_options_upgrade_on_sdp',
    answer: async ({ inner }) => {
      const policy = await inner.call(TRADE_OPTIONS_POLICY, undefined);
      if (!policy.ok) return refused(policy);
      // Paper option orders are open to every account: there is no options level to upgrade to.
      const open = policy.data.allowed.paperOptionsOrders;
      return ok({ should_show: !open, should_include_null_risk_tolerance: false, paper: true });
    },
  },
];
