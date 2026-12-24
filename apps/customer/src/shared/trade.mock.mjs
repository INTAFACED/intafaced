import {
  book,
  fillOf,
  markets,
  orderFor,
  previewFor,
  startingBalances,
  tickers,
  wireBalances,
  wireTicker,
  add,
  sub,
  mul,
} from './trade.fixtures.mjs';

const VENUE_OFF = {
  status: 404,
  json: { code: 'NotFound', message: 'the user-venue door is off', intafacedCode: 'trade.user_venue_off' },
};
const DESK_LAW_UNSET = 'OTC quotes are not available yet: the spread, minimum stake, and counterparty are not set.';
const DESK_UNPUBLISHED = {
  published: false,
  statusLine: 'published=0 residual=otc_desk_law_unset',
  residual: DESK_LAW_UNSET,
  assets: null,
  minTier: null,
  makerRouting: {
    published: false,
    socket: 'socket.otc-maker-routing',
    residual: 'Sending this OTC trade to an outside maker is not available yet. Only the platform can be the counterparty.',
  },
  midFeed: {
    wiring: 'flag_off',
    published: false,
    socket: 'socket.otc-mid-feed',
    residual: 'A live OTC reference price is not available yet. The desk will not guess a price.',
    bootMapAllowed: true,
    liveObservationFeed: false,
  },
  residuals: {
    deskLaw: DESK_LAW_UNSET,
    assets: DESK_LAW_UNSET,
    minTier: DESK_LAW_UNSET,
    makerRouting: 'Sending this OTC trade to an outside maker is not available yet. Only the platform can be the counterparty.',
    midFeed: 'A live OTC reference price is not available yet. The desk will not guess a price.',
  },
};
const HARNESS_USER = '00000000-0000-4000-8000-000000000001';
export const doorOff = (message) =>
  message.text().startsWith('Failed to load resource: the server responded with a status of 404') &&
  /\/api\/v1\/venue\/(market-states|tickers)$/.test(new URL(message.location().url).pathname);

export async function mock(page, overrides = {}) {
  const world = { balances: startingBalances(), orders: [], trades: [], counter: 0 };
  const calls = [];
  const held = [];
  const answer = async (route, value, request) => {
    if (value === 'error') return route.fulfill({ status: 500, body: 'no' });
    if (value === 'abort') return route.abort('connectionreset');
    const resolved = typeof value === 'function' ? await value(request) : value;
    if (resolved && typeof resolved === 'object' && 'status' in resolved && 'json' in resolved)
      return route.fulfill({ status: resolved.status, json: resolved.json });
    return route.fulfill({ status: 200, json: resolved });
  };
  const trpc = (data) => ({ result: { data } });

  const defaults = {
    venueMarketStates: VENUE_OFF,
    venueTickers: VENUE_OFF,
    me: () => trpc({ userId: HARNESS_USER, handle: 'harness_me', emailVerified: true }),
    kycStatus: () => trpc({ tier: 'basic', records: [] }),
    businesses: () => trpc([]),
    venueStatus: () => ({ enabled: false }),
    deskStatus: () => trpc(DESK_UNPUBLISHED),
    convertBounds: () => trpc({ convert: null, oneClickBuy: null }),
    markets: () => markets,
    tickers: () => tickers(),
    ticker: ({ symbol }) => wireTicker(symbol),
    balance: () => wireBalances(world.balances),
    preview: ({ body }) => previewFor(body),
    place: ({ body }) => {
      const order = orderFor(body, `order-${(world.counter += 1)}`);
      const trade = fillOf(body, order.id);
      const [base, quote] = body.symbol.split('/');
      if (body.side === 'buy') {
        world.balances[quote] = sub(world.balances[quote] ?? '0', trade.cost);
        world.balances[base] = add(world.balances[base] ?? '0', sub(trade.amount, trade.fee.cost));
      } else {
        world.balances[base] = sub(world.balances[base] ?? '0', trade.amount);
        world.balances[quote] = add(world.balances[quote] ?? '0', sub(trade.cost, trade.fee.cost));
      }
      world.orders.push(order);
      world.trades.push(trade);
      return order;
    },
    orders: () => world.orders,
    trades: () => world.trades,
  };
  const served = { ...defaults, ...overrides };

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    let name;
    const request = { method, url, body: undefined, symbol: undefined };
    if (method !== 'GET') {
      try {
        request.body = JSON.parse(route.request().postData() ?? 'null');
      } catch {
        request.body = null;
      }
    }
    if (path === '/api/v1/markets') name = 'markets';
    else if (path === '/api/v1/tickers') name = 'tickers';
    else if (path.startsWith('/api/v1/ticker/')) {
      name = 'ticker';
      request.symbol = decodeURIComponent(path.slice('/api/v1/ticker/'.length));
    } else if (path === '/api/v1/account/balance') name = 'balance';
    else if (path === '/api/v1/orders/preview') name = 'preview';
    else if (path === '/api/v1/orders' && method === 'POST') name = 'place';
    else if (path === '/api/v1/orders/open' || path === '/api/v1/orders/closed') name = 'orders';
    else if (path === '/api/v1/account/trades') name = 'trades';
    else if (path === '/api/v1/venue/market-states') name = 'venueMarketStates';
    else if (path === '/api/v1/venue/tickers') name = 'venueTickers';
    else if (path === '/api/identity/trpc/me') name = 'me';
    else if (path === '/api/identity/trpc/kyc.status') name = 'kycStatus';
    else if (path === '/api/bank/trpc/business.list') name = 'businesses';
    else if (path === '/api/v1/venue/status') name = 'venueStatus';
    else if (path === '/api/trade/trpc/otc.deskStatus') name = 'deskStatus';
    else if (path === '/api/trade/trpc/otc.convertBounds') name = 'convertBounds';
    calls.push({ name: name ?? path, method, body: request.body });
    if (!name || !(name in served)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    if (served[name] === 'hang') return void held.push({ route, name, request });
    return answer(route, served[name], request);
  });

  return {
    world,
    calls,
    of: (name) => calls.filter((call) => call.name === name),
    set: (name, value) => {
      served[name] = value;
    },
    release: async () => {
      for (const key of Object.keys(served)) if (served[key] === 'hang') served[key] = defaults[key];
      for (const { route, name, request } of held.splice(0)) await answer(route, defaults[name], request);
    },
    book,
    mul,
  };
}

export const refusal = (code, message = 'refused', status = 403) => ({
  status,
  json: { error: code, message },
});
export const trpcRefusal = (code, message = 'refused', status = 403) => ({
  status,
  json: { error: { message, code: -32600, data: { intafacedCode: code } } },
});
