import { test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage, startDemoNode } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

export const LEAST_PLOT = 12 * 16;

const LIVE_FIGURES = {
  'BTC-PERP': {
    mark: '59990',
    rate: '0.0000125',
    openInterest: '28412.53',
    open: '63803',
    change: '-3813',
    changePct: '-0.0598',
    volume: '2845123456.7',
  },
  'ETH-PERP': {
    mark: '3000',
    rate: '-0.0000125',
    openInterest: '612345.8',
    open: '2887.65',
    change: '112.35',
    changePct: '0.0389',
    volume: '912345678.9',
  },
};

const MORE_PERPS = ['XSTK', 'XSTD', 'XRSK', 'XLIQ', 'XFND', 'XBIL', 'XCRS', 'XTGM', 'XDEV'].map((base) => ({
  symbol: `${base}-PERP`,
  baseAsset: base,
  mark: '100',
  rate: '0.0000125',
  openInterest: '1500',
  open: '87.5',
  change: '12.5',
  changePct: '0.1429',
  volume: '123456.7',
}));

function moreCandles(asked, like = 'ETH-PERP') {
  const url = new URL(asked.replace('chart-candles', 'candles'));
  url.searchParams.set('symbol', like);
  const older = url.searchParams.has('before');
  url.searchParams.delete('before');
  const { status, json } = demoAnswer(url.toString(), 'GET', null, { signedIn: true, now: DEMO_NOW });
  return { status, json: { ...json, value: older ? [] : json.value, depth: 720 } };
}

export async function publishLiveFigures(page, overrides = {}) {
  const days = [...Object.entries(LIVE_FIGURES), ...MORE_PERPS.map((m) => [m.symbol, m])].map(([symbol, live]) => [
    symbol,
    {
      symbol,
      ...Object.fromEntries(['last', 'high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((none) => [none, null])),
      quoteVolume: live.volume,
      mark: live.mark,
      open: live.open,
      change: live.change,
      changePct: live.changePct,
    },
  ]);
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: Object.fromEntries(days) }),
    }),
  );
  await page.route(/\/api\/v1\/venue\/(chart-)?candles\?/, (route) =>
    MORE_PERPS.some((m) => m.symbol === new URL(route.request().url()).searchParams.get('symbol'))
      ? route.fulfill(moreCandles(route.request().url()))
      : route.fallback(),
  );
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const listed = answer.json.value;
    const template = listed.find((m) => m.symbol === 'ETH-PERP');
    const extra = template ? MORE_PERPS.map((m) => ({ ...template, symbol: m.symbol, baseAsset: m.baseAsset })) : [];
    const markets = [...listed, ...extra].map((m) => {
      const base = MORE_PERPS.find((p) => p.symbol === m.symbol) ?? LIVE_FIGURES[m.symbol];
      const live = base && overrides[m.symbol] ? { ...base, ...overrides[m.symbol] } : (overrides[m.symbol] ?? base);
      if (!live) return m;
      return {
        ...m,
        mark: { known: true, value: live.mark },
        funding: {
          known: true,
          value: { rate: live.rate, intervalSeconds: 3600, nextFundingAt: new Date(DEMO_NOW + 3_600_000).toISOString() },
        },
        openInterest: { known: true, value: { size: live.openInterest, capSize: null } },
        ...(live.minOrderNotional ? { minOrderNotional: live.minOrderNotional } : {}),
      };
    });
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify({ ...answer.json, value: markets }),
    });
  });
}

const MORE_SPOT = ['XSA', 'XSB', 'XSC', 'XSD', 'XSE', 'XSF'].map((base) => ({ symbol: `${base}-USDC`, baseAsset: base }));

export async function publishSpotMarkets(page) {
  const answerTo = (route) => {
    const asked = route.request();
    return demoAnswer(asked.url(), asked.method(), asked.postData(), { signedIn: true, now: DEMO_NOW }).json;
  };
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) => {
    const read = answerTo(route);
    const extra = MORE_SPOT.map(({ symbol }) => [symbol, { ...read.value['PURR-USDC'], symbol }]);
    return route.fulfill({ json: { ...read, value: { ...read.value, ...Object.fromEntries(extra) } } });
  });
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const read = answerTo(route);
    const template = read.value.find((m) => m.symbol === 'PURR-USDC');
    return route.fulfill({ json: { ...read, value: [...read.value, ...MORE_SPOT.map((one) => ({ ...template, ...one }))] } });
  });
  await page.route(/\/api\/v1\/venue\/(chart-)?candles\?/, (route) =>
    MORE_SPOT.some((m) => m.symbol === new URL(route.request().url()).searchParams.get('symbol'))
      ? route.fulfill(moreCandles(route.request().url(), 'PURR-USDC'))
      : route.fallback(),
  );
}

export async function publishValueHistory(page) {
  const dayStart = Math.floor(DEMO_NOW / 86_400_000) * 86_400_000;
  const line = (values) => ({
    known: true,
    value: values.map((value, i) => ({ at: new Date(dayStart + i * 45 * 60_000).toISOString(), value })),
  });
  await page.route(/\/api\/v1\/venue\/account-history/, (route) =>
    route.fulfill({
      json: {
        venueId: 'test-venue',
        asOf: new Date(DEMO_NOW).toISOString(),
        value: {
          range: new URL(route.request().url()).searchParams.get('range'),
          asset: 'USDC',
          accountValue: line(['17510.2', '17624.9', '17580.4', '17702.15', '17688.3', '17811.65']),
          pnl: line(['0', '114.7', '70.2', '191.95', '178.1', '301.45']),
        },
      },
    }),
  );
}

export async function routeDeskSettings(page, namespace = 'trade.desk.settings', value = null) {
  let version = 0;
  await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/preferences.get')) {
      const input = JSON.parse(url.searchParams.get('input') ?? '{}');
      if (input.namespace !== namespace) return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: { data: { namespace, version, value } } }),
      });
    }
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.namespace !== namespace) return route.fallback();
    version += 1;
    value = body.value ?? null;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        result: { data: { namespace, version, value, outcome: 'stored' } },
      }),
    });
  });
}

export async function routeChartMarkets(page, { more = false } = {}) {
  await page.route(/\/api\/v1\/venue\/chart-markets(\?|$)/, (route) => {
    const listed = demoAnswer(route.request().url().replace('chart-markets', 'markets'), 'GET', null, { signedIn: true, now: DEMO_NOW });
    if (!listed || listed.status !== 200) return route.fallback();
    const template = listed.json.value.find((m) => m.symbol === 'ETH-PERP');
    const extra = more && template ? MORE_PERPS.map((m) => ({ ...template, symbol: m.symbol, baseAsset: m.baseAsset })) : [];
    const value = [...listed.json.value, ...extra].map(({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, status }) => {
      return { symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, status };
    });
    const intervals = ['1m', '5m', '15m', '1h', '4h', '1d'];
    return route.fulfill({
      json: { venueId: listed.json.venueId, asOf: new Date(DEMO_NOW).toISOString(), venueName: 'TEST venue', test: true, intervals, value },
    });
  });
  await page.route(/\/api\/v1\/venue\/chart-candles\?/, (route) => {
    const url = new URL(route.request().url().replace('chart-candles', 'candles'));
    for (const [name, symbol] of url.searchParams)
      if (more && MORE_PERPS.some((m) => m.symbol === symbol)) url.searchParams.set(name, 'ETH-PERP');
    const answer = demoAnswer(url.toString(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, depth: 720 } });
  });
}

export async function refuseUnverified(page) {
  await page.route(/\/api\/v1\/venue\/(markets|book|trades|candles|best-prices)(\?|$)/, (route) =>
    route.fulfill({
      status: 403,
      json: {
        code: 'PermissionDenied',
        message: 'Verification tier "basic" required for trade in GB',
        intafacedCode: 'denied.kyc_required',
        requiredTier: 'basic',
      },
    }),
  );
  await page.route(/\/api\/v1\/venue\/chart-candles\?/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url().replace('chart-candles', 'candles'), 'GET', null, { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, depth: 720 } });
  });
}

export async function connectDeskWallet(page) {
  await page
    .getByTestId('perps-bar')
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  await connectDemoWallet(page, { signedIn: true });
}

export function openTradeDesk(page, width, height, answers) {
  return openDesk(page, width, height, answers, '/trade/futures?layout=trade');
}

export async function openDesk(page, width, height, answers = async () => {}, path = '/trade/futures') {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await answers();
  await page.goto(path);
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

export async function routeDayTicker(page) {
  await page.route('**/api/v1/venue/tickers*', async (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    const body = structuredClone(answer.json);
    body.value = {
      ...body.value,
      'BTC-PERP': {
        symbol: 'BTC-PERP',
        last: null,
        high: null,
        low: null,
        baseVolume: null,
        quoteVolume: null,
        bid: null,
        ask: null,
        spread: null,
        mark: '58847',
        open: '62660',
        change: '-3813',
        changePct: '-0.060852218321097989',
      },
    };
    await route.fulfill({ status: answer.status ?? 200, json: body });
  });
}

export async function showPart(page, name) {
  await page.getByTestId('perps-phone-tabs').getByRole('button', { name, exact: true }).click();
}

const MY_TWO_PAGES = {
  id: 'my-two-pages',
  name: 'My two pages',
  savedAt: new Date(DEMO_NOW - 86_400_000).toISOString(),
  desk: {
    v: 2,
    columns: 24,
    panels: [
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 18, h: 24 } },
      { id: 'orders', type: 'orders', settings: {}, grid: { x: 18, y: 0, w: 6, h: 12 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 18, y: 12, w: 6, h: 12 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: 24, w: 6, h: 24 } },
    ],
  },
};

export async function openTwoPageDesk(page, width, height) {
  await openDesk(page, width, height, () =>
    routeDeskSettings(page, 'trade.desk.layouts', {
      layouts: [],
      active: null,
      deleted: [],
      perps: { active: MY_TWO_PAGES.id, layouts: [MY_TWO_PAGES] },
    }),
  );
  await page.getByTestId('perps-layouts').getByRole('button', { name: MY_TWO_PAGES.name, exact: true }).click();
}

export async function takeDockedTicketOff(page) {
  await page.getByTestId('perps-ticket').getByRole('button', { name: 'Panel menu' }).click();
  await page.getByRole('menuitem', { name: 'Remove panel' }).click();
  await page.getByTestId('perps-ticket').waitFor({ state: 'hidden' });
}

/** The parts of a text that a person can't see without scrolling: outside their panel or the window, or under something else. */
export const hiddenText = (locator) =>
  locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].flatMap((line) => {
      const spots = [line.top + 1, line.bottom - 1].map((y) => document.elementFromPoint(line.left + line.width / 2, y));
      const over = spots.find((top) => !top || !el.contains(top));
      return over === undefined
        ? []
        : [
            `${Math.round(line.top)}-${Math.round(line.bottom)}: ${over ? `under ${over.tagName}.${over.className}` : 'outside the window'}`,
          ];
    });
  });

export const across = (inner, outer) => inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5;

export async function cutIn(root) {
  return root.evaluate((el) => {
    const cut = [];
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
      cut.push(`${el.className} out of the window: ${JSON.stringify(r)}`);
    for (const one of [el, ...el.querySelectorAll('*')]) {
      if (!one.getClientRects().length || one.closest('.lit-sr')) continue;
      const style = getComputedStyle(one);
      if (style.overflowX !== 'visible' && style.overflowX !== 'auto' && one.scrollWidth > one.clientWidth + 1)
        cut.push(`${one.tagName}.${one.className} "${one.textContent.slice(0, 30)}" cut across`);
      if (style.textOverflow === 'ellipsis' && one.scrollWidth > one.clientWidth + 1) cut.push(`${one.textContent} ends in an ellipsis`);
    }
    return cut;
  });
}
export const boxOf = (locator) => locator.evaluate((el) => JSON.parse(JSON.stringify(el.getBoundingClientRect())));
const styleOf = (locator, ...props) =>
  locator.evaluate((el, names) => {
    const style = getComputedStyle(el);
    return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(name)]));
  }, props);
export const sized = async (locator, ...props) =>
  Object.fromEntries(
    Object.entries(await styleOf(locator, ...props)).map(([name, value]) => [
      name,
      /^[\d.]+px$/.test(value) ? `${Math.round(parseFloat(value))}px` : value,
    ]),
  );

export let node;
export function useDemoNode() {
  test.beforeAll(async () => {
    node = await startDemoNode();
  });
  test.afterAll(async () => {
    await node?.close();
  });
}

const DEMO_USER = '00000000-0000-4000-8000-000000000001';

export async function routeDeskAlerts(page) {
  const store = { items: [], triggers: [], writes: [] };
  let made = 0;
  const reply = (route, data) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: { data } }) });
  const evaluation = { markSource: 'live', canFire: true, code: null };
  store.fire = (id, markPrice, firedAt) => {
    const row = store.items.find((one) => one.id === id);
    Object.assign(row, { status: 'fired', firedAt, fireCount: 1, lastFiredAt: firedAt, updatedAt: firedAt });
    store.triggers.unshift({
      seq: 1,
      alertId: id,
      marketId: row.market.symbol,
      condition: row.condition,
      targetPrice: row.targetPrice,
      markPrice,
      source: row.source,
      firedAt,
      notificationId: null,
      deliveries: [],
      webhook: null,
    });
  };
  const limits = { expiryDays: 30, textLength: 200, frequencies: ['once', 'every_crossing'] };
  const asked = /\/api\/notify\/trpc\/notify\.(alerts|alertTriggers|alertQuota|createAlert|updateAlert|setAlertActive|deleteAlert)(\?|$)/;
  await page.route(asked, (route) => {
    const proc = new URL(route.request().url()).pathname.split('/').pop();
    if (proc === 'notify.alerts') return reply(route, { items: store.items, evaluation });
    if (proc === 'notify.alertTriggers') return reply(route, { retentionDays: 30, items: store.triggers });
    if (proc === 'notify.alertQuota')
      return reply(route, { kind: 'price', used: store.items.length, max: 20, burst: null, maxConditions: null, limits });
    const body = route.request().postDataJSON();
    store.writes.push({ proc, body });
    const at = new Date(DEMO_NOW).toISOString();
    if (proc === 'notify.createAlert') {
      made += 1;
      const row = {
        id: `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
        userId: DEMO_USER,
        marketId: body.market.symbol,
        market: body.market,
        kind: body.kind,
        direction: body.direction,
        condition: body.condition,
        targetPrice: body.targetPrice,
        status: 'active',
        firedAt: null,
        createdAt: at,
        updatedAt: at,
        name: null,
        message: body.message ?? null,
        expiresAt: body.expiresAt ?? null,
        extras: [],
        frequency: body.frequency ?? 'once',
        source: body.source ?? 'mark',
        fireCount: 0,
        lastFiredAt: null,
        stopReason: null,
        channels: null,
        webhookUrl: null,
      };
      store.items.unshift(row);
      return reply(route, { alert: row, evaluation });
    }
    const row = store.items.find((one) => one.id === body.id);
    if (proc === 'notify.updateAlert') {
      const { id: _, ...edit } = body;
      Object.assign(row, edit, { updatedAt: at });
      return reply(route, { alert: row });
    }
    if (proc === 'notify.setAlertActive') {
      const crossing = { greater_than: 'crossing_up', less_than: 'crossing_down' };
      if (row.status === 'fired') Object.assign(row, { firedAt: null, condition: crossing[row.condition] ?? row.condition });
      Object.assign(row, { status: body.active ? 'active' : 'stopped', updatedAt: at });
      return reply(route, { changed: true, alert: row });
    }
    store.items = store.items.filter((one) => one.id !== body.id);
    return reply(route, { deleted: Boolean(row) });
  });
  return store;
}

/** `now`: for a test that lets time pass, so that its prices are as new as its clock. */
export async function routeOwnerSignedReview(page, now = () => DEMO_NOW) {
  const asOf = () => (now() === DEMO_NOW ? {} : { asOf: new Date(now()).toISOString() });
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/best-prices(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, ...asOf(), slippageCapBps: { known: true, value: '50' } } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(now()).toISOString(),
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '58.843' },
          role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.264794' }),
          builderFee: known({ asset: 'USDC', amount: '0.058843' }),
          perpetual: {
            leverageBps: 100000,
            marginMode: 'cross',
            initialMargin: known('58.843'),
            liquidationPrice: known(intent.side === 'sell' ? '64700' : '53500'),
          },
        },
      },
    });
  });
}

const TEST_BREAKEVEN = {
  symbol: 'BTC-PERP',
  side: 'sell',
  quantity: '0.25',
  entryPrice: '58790.2',
  openingFees: '1.3766',
  closeFeeBps: '5.5',
  exactPrice: '58828.0617',
  triggerPrice: '58829',
  replaces: [`0x${'810004'.padStart(32, '0')}`],
  next: 'call_again',
};
export const routeBreakeven = (page, figures = {}) =>
  page.route(/\/api\/v1\/venue\/protections\/breakeven(\?|$)/, (route) => {
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
    const prepared = {
      venueId: status.venue.id,
      signer: route.request().postDataJSON().signer,
      nonce: '1',
      venueClientOrderId: `0x${'1'.padStart(32, '0')}`,
      typedData: {
        domain: { name: 'TEST venue', version: '1', chainId: status.chainId },
        types: { Order: [{ name: 'action', type: 'string' }] },
        primaryType: 'Order',
        message: { action: 'TEST-breakeven' },
      },
      digest: `0x${'ab'.repeat(32)}`,
    };
    return route.fulfill({
      json: { ...TEST_BREAKEVEN, ...figures, steps: [{ does: 'place_stop', actionKey: 'TEST-breakeven', prepared, reused: false }] },
    });
  });

export function venueAsks(page) {
  const asked = { previews: [], sent: [] };
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    const path = new URL(r.url()).pathname;
    if (path === '/api/v1/venue/preview') asked.previews.push(r.postDataJSON().intent);
    else if (/^\/api\/v1\/venue\/(prepare|submit)$/.test(path)) asked.sent.push({ path, body: r.postDataJSON() });
  });
  return asked;
}
