import { describe, expect, it } from 'vitest';
import { INSTRUMENT_ROUTES } from './instruments.js';
import { expectStoredShape, redesignApp, refuse, rest, trpc, type Upstream } from './harness.test-support.js';

// Every figure below is TEST data in the owning service's own reply shape (packages/contracts/src/trade-venue-door.ts,
// trade-coin-facts-procedures.ts); none comes from the redesign's stored answers.
const AS_OF = '2026-12-07T01:00:00.000Z';

function market(symbol: string, over: Record<string, unknown> = {}) {
  const [base, quote] = symbol.split('-');
  return {
    symbol,
    kind: 'perpetual',
    baseAsset: base,
    quoteAsset: quote,
    tickSize: '0.1',
    lotSize: '0.001',
    status: 'trading',
    session: { known: false },
    listing: { opensAt: '2026-01-15T00:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
    assetClass: 'crypto',
    ...over,
  };
}

const marketStates = (markets: unknown[]) =>
  rest({ venueId: 'sim', asOf: AS_OF, value: { venue: { id: 'sim', displayName: 'TEST venue' }, markets, test: true, label: 'TEST' } });

const MARKETS = marketStates([market('BTC-USDC'), market('ETH-USDC', { kind: 'spot', status: 'halted' })]);

const TICKERS = rest({
  venueId: 'sim',
  asOf: AS_OF,
  test: true,
  value: {
    'BTC-USDC': {
      symbol: 'BTC-USDC',
      last: null,
      mark: '101.5',
      high: '110',
      low: '90',
      baseVolume: '12',
      quoteVolume: '1200',
      bid: '101',
      ask: '102',
      spread: '1',
      open: '99',
    },
    'ETH-USDC': {
      symbol: 'ETH-USDC',
      last: '20.25',
      high: null,
      low: null,
      baseVolume: null,
      quoteVolume: null,
      bid: '20',
      ask: '20.5',
      spread: '0.5',
    },
  },
});

const candle = (openAt: string, high: string, low: string, volume: string) => ({
  openAt,
  openPrice: '100',
  highPrice: high,
  lowPrice: low,
  closePrice: '100',
  baseVolume: volume,
});
const CANDLES = rest({
  venueId: 'sim',
  asOf: AS_OF,
  test: true,
  value: [
    candle('2026-12-05T00:00:00.000Z', '120', '80', '10'),
    candle('2026-12-06T00:00:00.000Z', '130', '95', '20'),
    candle('2026-12-07T00:00:00.000Z', '105', '97', '3'),
  ],
});

const COIN = trpc({
  status: 'known',
  asset: 'BTC',
  name: 'TEST coin',
  symbol: 'BTC',
  marketCap: '1000000',
  circulatingSupply: '19000',
  totalSupply: '21000',
  maxSupply: '21000',
  description: 'TEST description',
  updatedAt: AS_OF,
  readAt: AS_OF,
  source: { name: 'TEST source', url: 'https://source.test/' },
});

const upstream: Upstream = {
  '/api/v1/venue/market-states': MARKETS,
  '/api/v1/venue/tickers': TICKERS,
  '/api/v1/venue/candles': CANDLES,
  '/api/trade/trpc/facts.coin': COIN,
  '/api/v1/venue/gated-list': rest({
    venueId: 'sim',
    asOf: AS_OF,
    value: [
      {
        symbol: 'BTC-USDC',
        open: false,
        code: 'trade.region_blocked',
        message: 'TEST blocked',
        blockers: [{ code: 'trade.region_blocked', message: 'TEST blocked' }],
      },
    ],
  }),
};

describe('the redesign instrument and market-data routes', () => {
  it('GET /instruments', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /instruments', '/instruments/?ids=ETH-USDC');
    const rows = body.results as Record<string, unknown>[];
    expect(rows.map((r) => r.id)).toEqual(['ETH-USDC']);
    expect(rows[0]).toMatchObject({
      symbol: 'ETH-USDC',
      type: 'spot',
      min_tick_size: '0.1',
      list_date: '2026-01-15',
      tradeable: false,
      internal_halt_reason: 'halted',
    });
    const all = await expectStoredShape(app, 'GET /instruments', '/instruments/');
    expect((all.results as unknown[]).length).toBe(2);
  });

  it('GET /instruments/{x}/shorting', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /instruments/{x}/shorting', '/instruments/BTC-USDC/shorting/');
    expect(body).toMatchObject({ instrument_id: 'BTC-USDC', fee: null, daily_fee: null });
    const unknown = await app.inject({ url: '/api/redesign/instruments/NOPE-USDC/shorting/' });
    expect(unknown.statusCode).toBe(404);
  });

  it('GET /instruments/{x}/v2/warnings', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const open = await expectStoredShape(app, 'GET /instruments/{x}/v2/warnings', '/instruments/ETH-USDC/v2/warnings/');
    expect(open).toEqual({ instrument_id: 'ETH-USDC', container: null, deeplink_labels: [] });
    // The stored answer recorded no warning (`container` null), so a blocked market's reasons take the gated list's shape.
    const blocked = await app.inject({ url: '/api/redesign/instruments/BTC-USDC/v2/warnings/' });
    expect(blocked.statusCode).toBe(200);
    expect(blocked.json().container).toMatchObject({ code: 'trade.region_blocked', message: 'TEST blocked' });
  });

  it('GET /marketdata/quotes', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /marketdata/quotes', '/marketdata/quotes/?ids=BTC-USDC,ETH-USDC&bounds=trading');
    const [btc, eth] = body.results as Record<string, unknown>[];
    expect(btc).toMatchObject({
      ask_price: '102',
      bid_price: '101',
      last_trade_price: '101.5',
      last_trade_price_source: 'mark',
      previous_close: '99',
      trading_halted: false,
      updated_at: AS_OF,
    });
    expect(eth).toMatchObject({ last_trade_price: '20.25', last_trade_price_source: 'last', trading_halted: true, has_traded: true });
  });

  it('GET /marketdata/token/v1', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /marketdata/token/v1', '/marketdata/token/v1/');
    expect(body).toEqual({ status: null, data: null });
  });

  it('GET /marketdata/fundamentals/{x}', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /marketdata/fundamentals/{x}', '/marketdata/fundamentals/BTC-USDC/');
    expect(body).toMatchObject({
      open: '100',
      high: '105',
      low: '97',
      volume: '3',
      market_date: '2026-12-07',
      high_52_weeks: '130',
      high_52_weeks_date: '2026-12-06',
      low_52_weeks: '80',
      low_52_weeks_date: '2026-12-05',
      average_volume: '11',
      average_volume_2_weeks: '11',
      market_cap: '1000000',
      float: '19000',
      shares_outstanding: '21000',
      description: 'TEST description',
      ceo: null,
    });
    expect(app.asked).toContain('GET /api/trade/trpc/facts.coin');
  });

  it('GET /marketdata/earnings', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(
      app,
      'GET /marketdata/earnings',
      '/marketdata/earnings/?instrument=/api/redesign/instruments/BTC-USDC/',
    );
    expect(body).toEqual({ results: [] });
    const equity = await redesignApp(INSTRUMENT_ROUTES, {
      ...upstream,
      '/api/v1/venue/market-states': marketStates([market('TSLA-USDC', { assetClass: 'equity' })]),
    });
    const unknown = await expectStoredShape(equity, 'GET /marketdata/earnings', '/marketdata/earnings/?instrument=TSLA-USDC');
    expect(unknown).toEqual({ results: null });
  });

  it('GET /marketdata/equities/ssr/v1', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /marketdata/equities/ssr/v1', '/marketdata/equities/ssr/v1/?ids=BTC-USDC');
    expect(body).toEqual({ status: 'SUCCESS', data: [] });
  });

  it('GET /marketdata/halts', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /marketdata/halts', '/marketdata/halts/');
    expect((body.results as Record<string, unknown>[]).map((r) => r.instrument_id)).toEqual(['ETH-USDC']);
  });

  it('GET /markets/XNYS/hours/{x}', async () => {
    const app = await redesignApp(INSTRUMENT_ROUTES, upstream);
    const body = await expectStoredShape(app, 'GET /markets/XNYS/hours/{x}', '/markets/XNYS/hours/2026-12-31/');
    expect(body).toMatchObject({
      date: '2026-12-31',
      is_open: true,
      is_twenty_four_seven_open: true,
      twenty_four_seven_opens_at: '2026-12-31T00:00:00Z',
      twenty_four_seven_closes_at: '2027-01-01T00:00:00Z',
      opens_at: null,
    });
    const bad = await app.inject({ url: '/api/redesign/markets/XNYS/hours/2026-02-30/' });
    expect(bad.statusCode).toBe(400);
  });

  it('passes a refusal through as it came', async () => {
    const denied = { code: 'edge.unauthenticated', error: 'TEST' };
    const app = await redesignApp(INSTRUMENT_ROUTES, { ...upstream, '/api/v1/venue/market-states': refuse(401, denied) });
    const res = await app.inject({ url: '/api/redesign/instruments/' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(denied);
    const facts = await redesignApp(INSTRUMENT_ROUTES, {
      ...upstream,
      '/api/trade/trpc/facts.coin': refuse(412, { error: { code: 'trade.coin_facts_source_unset' } }),
    });
    expect((await facts.inject({ url: '/api/redesign/marketdata/fundamentals/BTC-USDC/' })).statusCode).toBe(412);
  });
});
