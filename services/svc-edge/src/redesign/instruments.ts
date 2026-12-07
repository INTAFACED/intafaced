import { formatAmount, parseUnboundedAmount } from '@intafaced/ledger-client/money';
import {
  venueCandlesReadSchema,
  venueGatedContractSchema,
  asOf,
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketState,
} from '@intafaced/contracts/trade-venue-door';
import { TRADE_COIN_FACTS } from '@intafaced/contracts/trade-coin-facts-procedures';
import { z } from 'zod';
import { ok, refused, REDESIGN_PREFIX, type RedesignAnswer, type RedesignContext, type RedesignRoute } from './route.js';

/**
 * The redesign's instrument and market-data routes (intafaced#14378), answered from our venue's own reads in svc-trade:
 * the markets we list (`/venue/market-states`), its tickers, candles and gated list, and svc-trade's coin facts. An
 * instrument's id is our market symbol (`BTC-USDC`), as `/instruments` answers it. A stock-market concept our venue has
 * no counterpart for (a borrow fee, a short-sale restriction, a company's CEO, an exchange's session times) is `null`,
 * listed in `no-counterpart.json`, never made up.
 */

const instrumentUrl = (id: string) => `${REDESIGN_PREFIX}/instruments/${encodeURIComponent(id)}/`;

/** An instrument named by its id or by its `instrument` url (the last path segment). */
function instrumentIdOf(raw: string): string {
  const parts = (raw.split('?')[0] ?? '').split('/').filter((p) => p !== '');
  const last = parts[parts.length - 1] ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** A comma-separated `ids` query, each an id or an instrument url; null when absent (every market). */
function idsOf(query: Readonly<Record<string, string>>): Set<string> | null {
  const raw = query.ids;
  if (raw === undefined || raw === '') return null;
  return new Set(
    raw
      .split(',')
      .map((s) => instrumentIdOf(s.trim()))
      .filter((s) => s !== ''),
  );
}

const unknownInstrument = (id: string): RedesignAnswer => ({
  status: 404,
  body: { code: 'edge.redesign_unknown_instrument', error: `No market we list has the id ${id}.` },
});

async function readMarkets(ctx: RedesignContext) {
  return ctx.inner.rest('/venue/market-states', venueMarketStatesSchema);
}

const listed = (m: VenueMarketState) => m.listing.open && !m.listing.delisted;
const tradable = (m: VenueMarketState) => listed(m) && m.listing.routing === 'show' && (m.status === 'trading' || m.status === null);

function instrumentOf(m: VenueMarketState) {
  const halted = m.status === 'halted';
  return {
    id: m.symbol,
    url: instrumentUrl(m.symbol),
    quote: `${REDESIGN_PREFIX}/marketdata/quotes/?ids=${encodeURIComponent(m.symbol)}`,
    fundamentals: `${REDESIGN_PREFIX}/marketdata/fundamentals/${encodeURIComponent(m.symbol)}/`,
    splits: null,
    state: listed(m) ? 'active' : 'inactive',
    market: null,
    simple_name: m.baseAsset,
    name: m.symbol,
    tradeable: tradable(m),
    tradability: tradable(m) ? 'tradable' : 'untradable',
    symbol: m.symbol,
    bloomberg_unique: null,
    margin_initial_ratio: null,
    maintenance_ratio: null,
    country: null,
    day_trade_ratio: null,
    list_date: m.listing.opensAt.slice(0, 10),
    min_tick_size: m.tickSize,
    type: m.kind,
    tradable_chain_id: null,
    acm_tradability: null,
    affiliate_tradability: null,
    fractional_tradability: null,
    // A perpetual is sold short by opening a short position; a spot market sells only what the account holds.
    short_selling_tradability: m.kind === 'perpetual' && tradable(m) ? 'tradable' : 'untradable',
    default_collar_fraction: null,
    ipo_program_status: null,
    ipo_program_cob_deadline: null,
    ipo_s1_url: null,
    ipo_roadshow_url: null,
    is_high_investment_risk: m.zone === 'higher_risk',
    is_high_risk_for_social: m.zone === 'higher_risk',
    is_spac: false,
    is_test: null,
    ipo_program_supports_dsp: false,
    ipoa_start_date: null,
    extended_hours_fractional_tradability: null,
    internal_halt_reason: halted ? 'halted' : '',
    internal_halt_details: '',
    internal_halt_sessions: null,
    internal_halt_start_time: null,
    internal_halt_end_time: null,
    internal_halt_source: halted ? 'venue' : '',
    all_day_tradability: null,
    notional_estimated_quantity_decimals: null,
    tax_security_type: null,
    reserved_buying_power_percent_queued: null,
    reserved_buying_power_percent_immediate: null,
    otc_market_tier: '',
    car_required: false,
    high_risk_maintenance_ratio: null,
    low_risk_maintenance_ratio: null,
    default_preset_percent_limit: null,
    affiliate: null,
    account_type_tradabilities: [],
    issuer_type: null,
  };
}

const instruments: RedesignRoute = {
  key: 'GET /instruments',
  async answer(ctx) {
    const r = await readMarkets(ctx);
    if (!r.ok) return refused(r);
    const ids = idsOf(ctx.query);
    const results = r.data.value.markets.filter((m) => ids === null || ids.has(m.symbol)).map(instrumentOf);
    return ok({ next: null, previous: null, results });
  },
};

const shorting: RedesignRoute = {
  key: 'GET /instruments/{x}/shorting',
  async answer(ctx) {
    const id = instrumentIdOf(ctx.params[0] ?? '');
    const r = await readMarkets(ctx);
    if (!r.ok) return refused(r);
    if (!r.data.value.markets.some((m) => m.symbol === id)) return unknownInstrument(id);
    // Our venue lends no shares: a short is a perpetual position, so there is no borrow fee or inventory.
    return ok({
      instrument: instrumentUrl(id),
      instrument_id: id,
      fee: null,
      fee_timestamp: null,
      inventory_range: null,
      inventory_timestamp: null,
      daily_fee: null,
      created_at: null,
      updated_at: null,
    });
  },
};

const gatedListSchema = asOf(z.array(venueGatedContractSchema));

const warnings: RedesignRoute = {
  key: 'GET /instruments/{x}/v2/warnings',
  async answer(ctx) {
    const id = instrumentIdOf(ctx.params[0] ?? '');
    const r = await ctx.inner.rest('/venue/gated-list', gatedListSchema);
    if (!r.ok) return refused(r);
    // The gated list names each perpetual open or blocked for this account; a blocked one carries every reason.
    const row = r.data.value.find((c) => c.symbol === id);
    const container = row && !row.open ? { code: row.code, message: row.message, blockers: row.blockers } : null;
    return ok({ instrument_id: id, container, deeplink_labels: [] });
  },
};

const quotes: RedesignRoute = {
  key: 'GET /marketdata/quotes',
  async answer(ctx) {
    const [markets, tickers] = await Promise.all([readMarkets(ctx), ctx.inner.rest('/venue/tickers', venueTickersReadSchema)]);
    if (!markets.ok) return refused(markets);
    if (!tickers.ok) return refused(tickers);
    const ids = idsOf(ctx.query);
    const at = tickers.data.asOf;
    const results = markets.data.value.markets
      .filter((m) => ids === null || ids.has(m.symbol))
      .map((m) => {
        const t = tickers.data.value[m.symbol];
        // A perpetual has no last print on the ticker; its price is the venue's mark, and the source says so.
        const last = t?.last ?? t?.mark ?? null;
        const source = t?.last ? 'last' : t?.mark ? 'mark' : null;
        return {
          ask_price: t?.ask ?? null,
          ask_size: null,
          venue_ask_time: at,
          bid_price: t?.bid ?? null,
          bid_size: null,
          venue_bid_time: at,
          last_trade_price: last,
          venue_last_trade_time: at,
          last_extended_hours_trade_price: null,
          last_non_reg_trade_price: null,
          venue_last_non_reg_trade_time: null,
          // The market never closes: the reference price is the venue's own 24-hour open.
          previous_close: t?.open ?? null,
          adjusted_previous_close: t?.open ?? null,
          previous_close_date: null,
          symbol: m.symbol,
          trading_halted: m.status === 'halted',
          has_traded: Boolean(t?.last),
          last_trade_price_source: source,
          last_non_reg_trade_price_source: null,
          updated_at: at,
          instrument: instrumentUrl(m.symbol),
          instrument_id: m.symbol,
          state: listed(m) ? 'active' : 'inactive',
        };
      });
    return ok({ results });
  },
};

const token: RedesignRoute = {
  key: 'GET /marketdata/token/v1',
  // Our live market data (svc-ws `/stream`) is public and takes no token; `/api/v1/stream/token` mints one only for an
  // API key's private stream, by POST. So there is no token to answer with.
  answer: async () => ok({ status: null, data: null }),
};

// Exact decimals for the candle figures (volumes and prices), never a float: the ledger's money parsing.
const toScaled = (s: string): bigint => parseUnboundedAmount(s);
const fromScaled = (v: bigint): string => formatAmount(v);
/** The mean of the last `n` values, truncated at 18 places; null when there are none. */
function meanOfLast(values: readonly string[], n: number): string | null {
  const tail = values.slice(-n);
  if (tail.length === 0) return null;
  return fromScaled(tail.reduce((sum, v) => sum + toScaled(v), 0n) / BigInt(tail.length));
}

const day = (iso: string) => iso.slice(0, 10);

const fundamentals: RedesignRoute = {
  key: 'GET /marketdata/fundamentals/{x}',
  async answer(ctx) {
    const id = instrumentIdOf(ctx.params[0] ?? '');
    const markets = await readMarkets(ctx);
    if (!markets.ok) return refused(markets);
    const market = markets.data.value.markets.find((m) => m.symbol === id);
    if (!market) return unknownInstrument(id);
    const [facts, candles] = await Promise.all([
      ctx.inner.call(TRADE_COIN_FACTS, { asset: market.baseAsset }),
      // A year of the venue's daily candles, oldest first: the last is today's.
      ctx.inner.rest('/venue/candles', venueCandlesReadSchema, { symbol: id, interval: '1d', limit: '365' }),
    ]);
    if (!facts.ok) return refused(facts);
    if (!candles.ok) return refused(candles);
    const rows = candles.data.value;
    const today = rows[rows.length - 1];
    let hi = rows[0];
    let lo = rows[0];
    for (const c of rows) {
      if (hi && toScaled(c.highPrice) > toScaled(hi.highPrice)) hi = c;
      if (lo && toScaled(c.lowPrice) < toScaled(lo.lowPrice)) lo = c;
    }
    const volumes = rows.map((c) => c.baseVolume);
    const coin = facts.data.status === 'known' ? facts.data : null;
    return ok({
      open: today?.openPrice ?? null,
      high: today?.highPrice ?? null,
      low: today?.lowPrice ?? null,
      volume: today?.baseVolume ?? null,
      overnight_volume: null,
      bounds: null,
      market_date: today ? day(today.openAt) : null,
      average_volume_2_weeks: meanOfLast(volumes, 14),
      // Over every daily candle read, up to a year.
      average_volume: meanOfLast(volumes, volumes.length),
      average_volume_30_days: meanOfLast(volumes, 30),
      high_52_weeks: hi?.highPrice ?? null,
      high_52_weeks_date: hi ? day(hi.openAt) : null,
      dividend_yield: null,
      // A coin's circulating supply is what trades freely; its total supply is every coin issued.
      float: coin?.circulatingSupply ?? null,
      low_52_weeks: lo?.lowPrice ?? null,
      low_52_weeks_date: lo ? day(lo.openAt) : null,
      market_cap: coin?.marketCap ?? null,
      pb_ratio: null,
      pe_ratio: null,
      shares_outstanding: coin?.totalSupply ?? null,
      description: coin?.description ?? null,
      instrument: instrumentUrl(id),
      ceo: null,
      headquarters_city: null,
      headquarters_state: null,
      sector: null,
      industry: null,
      num_employees: null,
      year_founded: null,
      payable_date: null,
      ex_dividend_date: null,
      financial_status_indicator: null,
      financial_status_description: null,
    });
  },
};

const earnings: RedesignRoute = {
  key: 'GET /marketdata/earnings',
  async answer(ctx) {
    const r = await readMarkets(ctx);
    if (!r.ok) return refused(r);
    const id = ctx.query.instrument ? instrumentIdOf(ctx.query.instrument) : null;
    const asked = id === null ? r.data.value.markets : r.data.value.markets.filter((m) => m.symbol === id);
    if (id !== null && asked.length === 0) return unknownInstrument(id);
    // A coin reports no earnings. A stock perpetual's company does, but we have no earnings read: unknown, not none.
    if (asked.some((m) => m.assetClass === 'equity')) return ok({ results: null });
    return ok({ results: [] });
  },
};

const ssr: RedesignRoute = {
  key: 'GET /marketdata/equities/ssr/v1',
  // A short-sale restriction is a stock exchange's rule on shorting shares; no market on our venue has one.
  answer: async () => ok({ status: 'SUCCESS', data: [] }),
};

const halts: RedesignRoute = {
  key: 'GET /marketdata/halts',
  async answer(ctx) {
    const r = await readMarkets(ctx);
    if (!r.ok) return refused(r);
    const results = r.data.value.markets
      .filter((m) => m.status === 'halted')
      .map((m) => ({
        instrument: instrumentUrl(m.symbol),
        instrument_id: m.symbol,
        symbol: m.symbol,
        source: 'venue',
        as_of: r.data.asOf,
      }));
    return ok({ results });
  },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const hoursUrl = (date: string) => `${REDESIGN_PREFIX}/markets/XNYS/hours/${date}/`;
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const hours: RedesignRoute = {
  key: 'GET /markets/XNYS/hours/{x}',
  async answer(ctx) {
    const date = ctx.params[0] ?? '';
    if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || shiftDay(date, 0) !== date) {
      return { status: 400, body: { code: 'edge.redesign_bad_date', error: 'The date is YYYY-MM-DD.' } };
    }
    // Our venue trades around the clock, every day: open the whole UTC day. A stock exchange's sessions have no counterpart.
    return ok({
      date,
      is_open: true,
      opens_at: null,
      closes_at: null,
      late_option_closes_at: null,
      extended_opens_at: null,
      extended_closes_at: null,
      all_day_opens_at: null,
      all_day_closes_at: null,
      previous_open_hours: hoursUrl(shiftDay(date, -1)),
      next_open_hours: hoursUrl(shiftDay(date, 1)),
      index_option_0dte_closes_at: null,
      index_option_non_0dte_closes_at: null,
      index_options_extended_hours: null,
      equity_options_extended_hours: null,
      fx_opens_at: null,
      fx_closes_at: null,
      fx_is_open: null,
      fx_is_open_holiday_inclusive: null,
      fx_is_open_weekend_inclusive: null,
      fx_next_open_hours: null,
      is_twenty_four_seven_open: true,
      twenty_four_seven_opens_at: `${date}T00:00:00Z`,
      twenty_four_seven_closes_at: `${shiftDay(date, 1)}T00:00:00Z`,
      previous_twenty_four_seven_market_hours: hoursUrl(shiftDay(date, -1)),
      next_twenty_four_seven_market_hours: hoursUrl(shiftDay(date, 1)),
    });
  },
};

export const INSTRUMENT_ROUTES: readonly RedesignRoute[] = [
  instruments,
  shorting,
  warnings,
  quotes,
  token,
  fundamentals,
  earnings,
  ssr,
  halts,
  hours,
];
