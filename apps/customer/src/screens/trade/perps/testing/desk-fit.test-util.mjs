import { test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage, startDemoNode } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

/** The least plot height that still reads as a chart: the kit's short canvas (templates.css, .lt-canvas-short, 12rem). */
export const LEAST_PLOT = 12 * 16;

/**
 * The figures a running venue publishes for the demo world's perpetuals, which its recording leaves unpublished: a mark,
 * a funding rate (one paid each way) and open interest, each as wide as a live list shows them: the figures, not the
 * headers, are what widen the table.
 */
const LIVE_FIGURES = {
  'BTC-PERP': { mark: '59990', rate: '0.0000125', openInterest: '28412.53', change: '-3813', changePct: '-0.0598', volume: '2845123456.7' },
  'ETH-PERP': { mark: '3000', rate: '-0.0000125', openInterest: '612345.8', change: '112.35', changePct: '0.0389', volume: '912345678.9' },
};

/**
 * More perpetuals, as the TEST venue simulator lists them: longer symbols than the demo world's in the Market column, and
 * enough rows for a two-digit rank.
 */
const MORE_PERPS = ['XSTK', 'XSTD', 'XRSK', 'XLIQ', 'XFND', 'XBIL', 'XCRS', 'XTGM', 'XDEV'].map((base) => ({
  symbol: `${base}-PERP`,
  baseAsset: base,
  mark: '100',
  rate: '0.0000125',
  openInterest: '1500',
  change: '12.5',
  changePct: '0.1429',
  volume: '123456.7',
}));

/**
 * The demo world's markets answer with each perpetual's live figures filled in, and the simulator's perpetuals after them;
 * the venue's one ticker read gives each its day.
 */
export async function publishLiveFigures(page, overrides = {}) {
  const days = [...Object.entries(LIVE_FIGURES), ...MORE_PERPS.map((m) => [m.symbol, m])].map(([symbol, live]) => [
    symbol,
    {
      symbol,
      ...Object.fromEntries(['last', 'high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((none) => [none, null])),
      quoteVolume: live.volume,
      mark: live.mark,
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

/** Answer an account record's reads and writes in memory (the desk's settings, unless named), so a change commits on the demo world. */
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

/**
 * The demo wallet connected from the desk. A phone shows one part of the desk at a time, and the connect key is the order
 * ticket's one step, so the Order part is shown for it, then the part the desk opens on again.
 */
export async function connectDeskWallet(page) {
  await page
    .getByTestId('perps-bar')
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  const order = page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Order', exact: true });
  const phone = await order.isVisible().catch(() => false);
  if (phone) await order.click();
  await connectDemoWallet(page, { signedIn: true });
  if (phone) await showPart(page, 'Chart');
}

/** The desk on the demo world at a window size, its wallet connected and its panels drawn. */
export async function openDesk(page, width, height, answers = async () => {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await answers();
  await page.goto('/trade/perps');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

/** The recording lists no perpetual's ticker: this TEST one gives BTC-PERP a day's move, as the venue publishes it. */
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
        change: '-3813',
        changePct: '-0.0608',
      },
    };
    await route.fulfill({ status: answer.status ?? 200, json: body });
  });
}

/** On a phone the desk shows one part of its layout at a time: this presses that part's key on the bar under the top bar. */
export async function showPart(page, name) {
  await page.getByTestId('perps-phone-tabs').getByRole('button', { name, exact: true }).click();
}

/** `inner` lies whole inside `outer`, across. */
export const across = (inner, outer) => inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5;

/** What inside `root` is cut: a box that clips its content, or the root itself out of the window. */
export async function cutIn(root) {
  return root.evaluate((el) => {
    const cut = [];
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
      cut.push(`${el.className} out of the window: ${JSON.stringify(r)}`);
    for (const one of [el, ...el.querySelectorAll('*')]) {
      // A word kept only for a screen reader is meant to be clipped.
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
/** A style's lengths in whole px (a rem size computes to a hair off: 7.9996px), its other values as they are. */
export const sized = async (locator, ...props) =>
  Object.fromEntries(
    Object.entries(await styleOf(locator, ...props)).map(([name, value]) => [
      name,
      /^[\d.]+px$/.test(value) ? `${Math.round(parseFloat(value))}px` : value,
    ]),
  );

/** The demo world's chain node, started before a file's tests and closed after them. */
export let node;
export function useDemoNode() {
  test.beforeAll(async () => {
    node = await startDemoNode();
  });
  test.afterAll(async () => {
    await node?.close();
  });
}

/** The demo world's signed-in person, as its session answer names them. */
export const DEMO_USER = '00000000-0000-4000-8000-000000000001';

/**
 * The person's price alerts kept as svc-notify keeps them, in memory for one test: what the desk saves, edits and deletes
 * is what the next read (a reload's included) lists. `fire` marks one fired at a mark and logs its firing, as the service
 * does when the price reaches it. `writes` are the changes sent, in order.
 */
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
        // What the service answers for a field the desk does not set.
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
