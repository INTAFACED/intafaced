import { describe, expect, it } from 'vitest';
import { expectStoredShape, redesignApp, refuse, rest, trpc, type Upstream } from './harness.test-support.js';
import { OPTIONS_CHAINS_ROUTES } from './options-chains.js';

// Every figure below is TEST: shaped as svc-trade answers (`optionsCatalogueAnswer`, `optionsPolicyAnswer`,
// `optionsVolumeAnswer`, the public `/api/v1/markets` listing), never a real quote.
const FAR = '2099-06-26T08:00:00.000Z';
const NEAR = '2099-03-27T08:00:00.000Z';

const row = (marketId: string, expiry: string, type: 'call' | 'put', quoted: boolean) => ({
  marketId,
  symbol: `TESTCOIN-${marketId}`,
  underlying: 'TESTCOIN',
  expiry,
  strike: '100',
  type,
  style: 'european',
  settlement: 'TEST fixing',
  bid: quoted ? '4.5' : null,
  ask: quoted ? '5.25' : null,
  iv: quoted ? '0.6' : null,
  openInterest: quoted ? '12' : null,
  volume: quoted ? '3' : null,
  chanceOfProfit: quoted ? { buy: '0.4', sell: '0.6' } : null,
  delta: quoted ? (type === 'put' ? '-0.45' : '0.55') : null,
  test: quoted,
  quoteSource: null,
  quoteReason: quoted ? null : 'no_quote_feed',
});

const PAGE_ONE = [row('m-call', NEAR, 'call', true)];
const PAGE_TWO = [row('m-put', FAR, 'put', true)];

const policy = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: { nonOptionsListing: true, optionsListing: false, optionsOrders: false, paperOptionsOrders: true, liveOptionsOrders: false },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

const market = (id: string) => ({
  id,
  symbol: `TESTCOIN-${id}`,
  active: true,
  orderable: true,
  paper: true,
  option: true,
  assetClass: 'crypto',
  contractSize: '0.1',
  precision: { amount: '1', price: '0.05' },
});

const upstream = (): Upstream => ({
  '/api/trade/trpc/options.catalogue': ({ query }) => {
    const input = JSON.parse(query.input ?? '{}') as { cursor?: string };
    return input.cursor === 'TEST-cursor'
      ? trpc({ rows: PAGE_TWO, nextCursor: null, reason: null, quoteReason: null })()
      : trpc({ rows: PAGE_ONE, nextCursor: 'TEST-cursor', reason: null, quoteReason: null })();
  },
  '/api/trade/trpc/options.policy': trpc(policy),
  '/api/trade/trpc/facts.optionsVolume': trpc({
    status: 'known',
    asset: 'TESTCOIN',
    volume: '42',
    readAt: '2099-01-01T00:00:00.000Z',
    source: { name: 'TEST market', url: 'https://example.test' },
  }),
  '/api/v1/markets': rest([market('m-call'), market('m-put')]),
});

type Results = Array<Record<string, unknown>>;

describe('redesign options chains (paper book)', () => {
  it('GET /options/chains', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(app, 'GET /options/chains', '/options/chains/?ids=TESTCOIN');
    expect(body.paper).toBe(true);
    const [chain] = body.results as Results;
    expect(chain).toMatchObject({
      id: 'TESTCOIN',
      can_open_position: true,
      expiration_dates: ['2099-03-27', '2099-06-26'],
      trade_value_multiplier: '0.1',
      min_ticks: { above_tick: '0.05', below_tick: '0.05' },
    });
  });

  it('GET /options/instruments', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(
      app,
      'GET /options/instruments',
      '/options/instruments/?chain_id=TESTCOIN&expiration_dates=2099-06-26&state=active&page_size=200',
    );
    expect(body.paper).toBe(true);
    expect(body.results).toEqual([
      expect.objectContaining({
        id: 'm-put',
        chain_id: 'TESTCOIN',
        type: 'put',
        strike_price: '100',
        state: 'active',
        tradability: 'tradable',
        expiration_datetime: FAR,
        trade_value_multiplier: '0.1',
        test: true,
      }),
    ]);
  });

  it('GET /marketdata/options', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(app, 'GET /marketdata/options', '/marketdata/options/?ids=m-put&include_all_sessions=true');
    expect(body.paper).toBe(true);
    expect(body.results).toEqual([
      expect.objectContaining({
        instrument_id: 'm-put',
        bid_price: '4.5',
        ask_price: '5.25',
        mark_price: '4.5',
        open_interest: 12,
        volume: 3,
        implied_volatility: '0.6',
        delta: '-0.45',
        chance_of_profit_long: '0.4',
        test: true,
      }),
    ]);
  });

  it('GET /marketdata/options/chains/stats/v1/{x}', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(
      app,
      'GET /marketdata/options/chains/stats/v1/{x}',
      '/marketdata/options/chains/stats/v1/TESTCOIN/',
    );
    expect(body.paper).toBe(true);
    const inner = body.data as { status: string; data: Record<string, unknown> };
    expect(inner.status).toBe('known');
    expect(inner.data).toMatchObject({ chain_id: 'TESTCOIN', options_volume_24h: '42', updated_at: '2099-01-01T00:00:00.000Z' });
    expect(Object.keys(inner.data.days_to_expiration_by_date as object)).toEqual(['2099-03-27', '2099-06-26']);
  });

  it('GET /options-product/simulated-returns/interest-rate-intervals', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(
      app,
      'GET /options-product/simulated-returns/interest-rate-intervals',
      '/options-product/simulated-returns/interest-rate-intervals',
    );
    expect(body).toEqual({ interestRateIntervals: [], paper: true });
  });

  it('GET /options/should_show_options_upgrade_on_sdp', async () => {
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, upstream());
    const body = await expectStoredShape(
      app,
      'GET /options/should_show_options_upgrade_on_sdp',
      '/options/should_show_options_upgrade_on_sdp/',
    );
    expect(body).toEqual({ should_show: false, should_include_null_risk_tolerance: false, paper: true });
    expect(app.asked).toEqual(['GET /api/trade/trpc/options.policy']);
  });

  it('answers a refusal of the catalogue as it came', async () => {
    const denied = { error: { message: 'TEST', data: { code: 'UNAUTHORIZED' } } };
    const app = await redesignApp(OPTIONS_CHAINS_ROUTES, { ...upstream(), '/api/trade/trpc/options.catalogue': refuse(401, denied) });
    const res = await app.inject({
      method: 'GET',
      url: '/api/redesign/options/instruments?chain_id=TESTCOIN',
      headers: { authorization: 'Bearer TEST' },
    });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body)).toEqual(denied);
  });
});
