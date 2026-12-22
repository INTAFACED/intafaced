import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const panel = (id, type, x, y, w, h, settings = {}) => ({ id, type, settings, grid: { x, y, w, h } });
const HOURLY = {
  v: 2,
  columns: 24,
  panels: [panel('chart', 'chart', 0, 0, 18, 24, { interval: '1h' }), panel('order', 'order-entry', 18, 0, 6, 24)],
};
const SAVED = {
  layouts: [],
  active: null,
  deleted: [],
  perps: { active: 'hourly', layouts: [{ id: 'hourly', name: 'Hourly', savedAt: '2026-12-01T00:00:00.000Z', desk: HOURLY }] },
};
const canvas = (page) => page.getByTestId('perps-chart').locator('canvas').first();

test('desk at 1440x900: opened again, it asks for the chart it was left on and the chart engine while the market list is still on its way', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', SAVED));
  await expect(canvas(page)).toBeVisible();

  let answerMarkets;
  const answered = new Promise((done) => (answerMarkets = done));
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, async (route) => {
    await answered;
    await route.fallback();
  });
  const asked = [];
  page.on('request', (r) => asked.push(new URL(r.url())));
  const candles = () => asked.filter((u) => u.pathname.endsWith('/venue/candles')).map((u) => u.search);
  await page.goto('/trade/futures');
  await expect.poll(() => asked.some((u) => u.pathname.endsWith('/venue/markets'))).toBe(true);
  await expect
    .poll(candles, { message: 'the last chart is asked for beside the market list' })
    .toEqual(['?symbol=BTC-PERP&interval=1h&limit=240']);
  await expect
    .poll(() => asked.some((u) => u.pathname.includes('lightweight-charts')), {
      message: 'the chart engine is asked for before any candle',
    })
    .toBe(true);
  await expect(canvas(page)).toBeHidden();

  answerMarkets();
  await expect(canvas(page)).toBeVisible();
  expect(candles(), 'the candles asked for early are the ones drawn').toHaveLength(1);
});

test('desk at 1440x900: reached from another screen, it asks for its status, markets and last chart together', async ({ page }) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', SAVED));
  await expect(canvas(page)).toBeVisible();
  const go = (to) =>
    page.evaluate((href) => {
      history.pushState(null, '', href);
      dispatchEvent(new PopStateEvent('popstate'));
    }, to);
  await go('/trade/convert');
  await expect(page.getByTestId('perps-chart')).toHaveCount(0);

  let answer;
  const answered = new Promise((done) => (answer = done));
  const asked = new Map();
  await page.route(/\/api\/v1\/venue\/(status|markets|candles)(\?|$)/, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    asked.set(name, (asked.get(name) ?? 0) + 1);
    await answered;
    await route.fallback();
  });
  await go('/trade/futures');
  await expect.poll(() => [...asked.keys()].sort()).toEqual(['candles', 'markets', 'status']);
  answer();
  await expect(canvas(page)).toBeVisible();
  expect(Object.fromEntries(asked), 'each is asked for once').toEqual({ candles: 1, markets: 1, status: 1 });
});
