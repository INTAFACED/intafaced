import { mock as tradeMock } from '../../../shared/trade.mock.mjs';
import { book } from '../../../shared/trade.fixtures.mjs';
import { kycAnswer } from '../../../shared/wire.fixtures.mjs';
import {
  candles,
  fills,
  markets,
  tickers,
  venueBalances,
  venueFills,
  venueOpenOrders,
  venuePositions,
  venueWallets,
  wireTicker,
} from './coin.fixtures.mjs';

const VENUE_OFF = { status: 404, json: { code: 'NotFound', message: 'the user-venue door is off', intafacedCode: 'trade.user_venue_off' } };

export async function mock(page, overrides = {}, options = {}) {
  const world = { young: false, history: 'long', now: Date.now(), ...options };
  await page.clock.setFixedTime(world.now);
  const base = await tradeMock(page, { markets: () => markets, tickers: () => tickers(world), ...overrides.trade });
  const calls = [];
  const held = [];
  const fulfill = async (route, value, request) => {
    if (value === 'error') return route.fulfill({ status: 500, body: 'no' });
    const resolved = typeof value === 'function' ? await value(request) : value;
    if (resolved && typeof resolved === 'object' && 'status' in resolved && 'json' in resolved)
      return route.fulfill({ status: resolved.status, json: resolved.json });
    return route.fulfill({ status: 200, json: resolved });
  };
  const defaults = {
    markets: () => markets,
    tickers: () => tickers(world),
    ticker: ({ symbol }) => (symbol in book ? wireTicker(symbol, world) : undefined),
    ohlcv: ({ symbol, timeframe, limit }) => candles(symbol, timeframe, limit, world.history, world.now),
    fills: () => fills(world.now),
    venueStatus: () => ({ enabled: false }),
    venueMarketStates: VENUE_OFF,
    venueTickers: VENUE_OFF,
    venueChartMarkets: VENUE_OFF,
    venueChartCandles: VENUE_OFF,
    venuePositions: () => venuePositions(),
    venueFills: () => venueFills(world.now),
    venueBalances: () => venueBalances(),
    venueOpenOrders: () => venueOpenOrders(),
  };
  const served = { ...defaults, ...overrides };
  delete served.trade;

  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let name = null;
    const request = { url, symbol: undefined, timeframe: undefined, limit: undefined };
    if (path === '/api/v1/markets') name = 'markets';
    else if (path === '/api/v1/tickers') name = 'tickers';
    else if (path.startsWith('/api/v1/ticker/')) {
      name = 'ticker';
      request.symbol = decodeURIComponent(path.slice('/api/v1/ticker/'.length));
    } else if (path.startsWith('/api/v1/ohlcv/')) {
      name = 'ohlcv';
      request.symbol = decodeURIComponent(path.slice('/api/v1/ohlcv/'.length));
      request.timeframe = url.searchParams.get('timeframe');
      request.limit = Number(url.searchParams.get('limit'));
    } else if (path === '/api/v1/account/trades') name = 'fills';
    else if (path === '/api/v1/venue/status') name = 'venueStatus';
    else if (path === '/api/v1/venue/market-states') name = 'venueMarketStates';
    else if (path === '/api/v1/venue/tickers') name = 'venueTickers';
    else if (path === '/api/v1/venue/chart-markets') name = 'venueChartMarkets';
    else if (path === '/api/v1/venue/positions') name = 'venuePositions';
    else if (path === '/api/v1/venue/fills') name = 'venueFills';
    else if (path === '/api/v1/venue/orders/open') name = 'venueOpenOrders';
    else if (path === '/api/v1/venue/balances') name = 'venueBalances';
    else if (path === '/api/v1/venue/chart-candles') {
      name = 'venueChartCandles';
      request.symbol = url.searchParams.get('symbol');
      request.timeframe = url.searchParams.get('interval');
      request.limit = Number(url.searchParams.get('limit'));
    }
    if (name === null) return route.fallback();
    calls.push({ name, symbol: request.symbol, timeframe: request.timeframe, limit: request.limit });
    if (served[name] === 'hang') return void held.push({ route, name, request });
    return fulfill(route, served[name], request);
  });

  const trpc = (json) => ({ status: 200, json: { result: { data: json } } });
  await page.route('**/api/tax/trpc/lotBook**', (route) => route.fulfill(trpc(overrides.lotBook ?? lotBook)));
  await page.route('**/api/bank/trpc/assets.list**', (route) => route.fulfill(trpc(overrides.assets ?? supportedAssets)));
  await page.route('**/api/protocol/trpc/venueWallet.status**', (route) => route.fulfill(trpc(overrides.venueWallets ?? venueWallets())));
  await page.route('**/api/protocol/trpc/embeddedWallet.status**', (route) =>
    route.fulfill(trpc({ provider: null, wallet: null, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } })),
  );
  await page.route('**/api/bank/trpc/business.list**', (route) => route.fulfill(trpc(overrides.businesses ?? [])));
  const accountFavorites = { namespace: 'trade.favorites', version: 0, value: null };
  await page.route('**/api/identity/trpc/kyc.status**', (route) => route.fulfill(trpc(kycAnswer())));
  await page.route('**/api/identity/trpc/preferences.get**', (route) => route.fulfill(trpc(accountFavorites)));
  await page.route('**/api/identity/trpc/preferences.set**', (route) => {
    const body = route.request().postDataJSON();
    const input = body?.json ?? body;
    if (input?.ifVersion !== accountFavorites.version)
      return route.fulfill({ status: 409, json: { error: { message: 'preferences.version_conflict', data: { code: 'CONFLICT' } } } });
    accountFavorites.version += 1;
    accountFavorites.value = input.value;
    return route.fulfill(trpc({ ...accountFavorites, outcome: 'stored' }));
  });

  return {
    ...base,
    world,
    calls,
    seen: (name) => calls.filter((call) => call.name === name),
    set: (name, value) => {
      served[name] = value;
    },
    release: async () => {
      for (const key of Object.keys(served)) if (served[key] === 'hang') served[key] = defaults[key];
      for (const { route, name, request } of held.splice(0)) await fulfill(route, defaults[name], request);
      await base.release();
    },
  };
}

const lotBook = {
  method: 'FIFO',
  preview: false,
  choices: { status: 'unwired', code: 'tax.basis_store_unwired' },
  indicator: 'indicator_not_tax_advice',
  assets: [{ assetId: 'BTC', openQty: '0.25', openCostUsd: '15000', held: '0.25', uncountedQty: '0' }],
  sales: [],
  lots: [],
  realizedUsd: '0',
  includeTransfers: true,
  feesUsd: '0',
  termRule: { status: 'unset', code: 'tax.term_rule_unset' },
  residuals: [],
};

const supportedAssets = {
  assets: [
    {
      assetId: 'BTC',
      kind: 'crypto',
      precision: 8,
      networks: [{ networkId: 'bitcoin', label: 'Bitcoin', contract: null, links: [] }],
      defaultNetworkId: 'bitcoin',
      allowedActions: ['deposit', 'withdraw', 'trade', 'transfer'],
      state: 'active',
    },
  ],
};
