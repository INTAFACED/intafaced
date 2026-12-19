import { test } from '@playwright/test';
import { DESK_PERP_PRESET_IDS, deskPresetOf } from '@intafaced/contracts/desk-layouts-preferences';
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
      };
    });
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify({ ...answer.json, value: markets }),
    });
  });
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

const OWN_PANELS = [
  ['account', 'account', 0, 0, 6, 10],
  ['markets', 'watchlist', 0, 10, 6, 14],
  ['chart', 'chart', 6, 0, 12, 24],
  ['orders', 'orders', 18, 0, 6, 12],
  ['positions', 'positions', 18, 12, 6, 12],
  ['order', 'order-entry', 18, 24, 6, 24],
];
export const OWN_DESK = 'My desk';
const TAB_OF = { 'chart-focus': 'Chart focus', 'two-charts': 'Two charts', scanner: 'Scanner', pnl: 'P&L', options: 'Options' };
const ownLayouts = () => ({
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'my-desk',
    layouts: [
      {
        id: 'my-desk',
        name: OWN_DESK,
        savedAt: new Date(DEMO_NOW).toISOString(),
        desk: {
          v: 2,
          columns: 24,
          panels: OWN_PANELS.map(([id, type, x, y, w, h]) => ({ id, type, settings: {}, grid: { x, y, w, h } })),
          links: {
            members: Object.fromEntries(OWN_PANELS.map(([id]) => [id, 'green'])),
            groups: { green: { symbol: 'BTC-PERP', venue: 'venue', kind: 'perpetual' } },
          },
        },
      },
      ...DESK_PERP_PRESET_IDS.filter((id) => TAB_OF[id]).map((id) => ({
        id,
        name: TAB_OF[id],
        savedAt: new Date(DEMO_NOW).toISOString(),
        desk: deskPresetOf(id, 'perpetual'),
      })),
    ],
  },
});

export async function keepOwnDesk(page) {
  await routeDeskSettings(page, 'trade.desk.layouts', ownLayouts());
}

const ROLES = {
  size: { body: '--lit-type-body-size', label: '--lit-type-label-size', micro: '--lit-type-micro-size', pane: '--lit-type-pane-size' },
  weight: { figure: '--ds-w-figure, 400', key: '--ds-w-label, 500', strong: '--ds-w-strong, 700' },
  px: {
    bar: '--lit-topbar-h',
    control: '--lit-control-h',
    row: '--lit-row-h',
    head: '--ds-h-head',
    columns: '--ds-h-columns',
    book: '--ds-h-book',
    rowKey: '--ds-h-row-key',
    review: '--ds-h-review',
    pad: '--lit-pad-panel',
    corner: '--lit-radius-chip',
  },
};

export const deskRoles = (page) =>
  page.evaluate((roles) => {
    const room = document.querySelector('.pd-room');
    const probe = document.createElement('span');
    room.append(probe);
    const read = (property, names) =>
      Object.fromEntries(
        Object.entries(names).map(([key, name]) => {
          probe.style.setProperty(property, `var(${name})`);
          return [key, getComputedStyle(probe).getPropertyValue(property)];
        }),
      );
    probe.style.position = 'absolute';
    const lengths = read('width', roles.px);
    const out = {
      ...read('font-size', roles.size),
      ...read('font-weight', roles.weight),
      ...Object.fromEntries(Object.entries(lengths).map(([key, value]) => [key, Number.parseFloat(value)])),
    };
    probe.remove();
    return out;
  }, ROLES);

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

export async function connectDeskWallet(page) {
  await page
    .getByTestId('perps-bar')
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  await connectDemoWallet(page, { signedIn: true });
}

export async function openDesk(page, width, height, answers = async () => {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await answers();
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

export async function openOwnDesk(page, width, height, answers = async () => {}) {
  await openDesk(page, width, height, async () => {
    await keepOwnDesk(page);
    await answers();
  });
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
      firedAt,
      notificationId: null,
      deliveries: [],
      webhook: null,
    });
  };
  await page.route(/\/api\/notify\/trpc\/notify\.(alerts|alertTriggers|createAlert|updateAlert|deleteAlert)(\?|$)/, (route) => {
    const proc = new URL(route.request().url()).pathname.split('/').pop();
    if (proc === 'notify.alerts') return reply(route, { items: store.items, evaluation });
    if (proc === 'notify.alertTriggers') return reply(route, { retentionDays: 30, items: store.triggers });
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
        message: null,
        expiresAt: null,
        extras: [],
        frequency: 'once',
        source: 'mark',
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
    store.items = store.items.filter((one) => one.id !== body.id);
    return reply(route, { deleted: Boolean(row) });
  });
  return store;
}

export async function routeOwnerSignedReview(page) {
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
    return route.fulfill({ status: answer.status, json: { ...answer.json, slippageCapBps: { known: true, value: '50' } } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '58.843' },
          role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.264794' }),
          builderFee: known({ asset: 'USDC', amount: '0.058843' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('58.843'), liquidationPrice: known('53500') },
        },
      },
    });
  });
}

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
