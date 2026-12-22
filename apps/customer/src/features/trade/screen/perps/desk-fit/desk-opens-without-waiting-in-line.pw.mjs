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

for (const [who, saved, chart] of [
  ['a trader with a saved layout', SAVED, '?symbol=BTC-PERP&interval=1h&limit=240'],
  ['a trader who never changed the layout', null, '?symbol=BTC-PERP&interval=5m&limit=240'],
])
  test(`desk at 1440x900: opened again by ${who}, it asks for the last chart and the chart engine beside the market list, and for its status once`, async ({
    page,
  }) => {
    await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', saved));
    await expect(canvas(page)).toBeVisible();

    let answer;
    const answered = new Promise((done) => (answer = done));
    let drawChart;
    const chartMayDraw = new Promise((done) => (drawChart = done));
    await page.route(/\/api\/v1\/venue\/(status|markets)(\?|$)/, async (route) => {
      await answered;
      await route.fallback();
    });
    await page.route(/\/api\/v1\/venue\/candles(\?|$)/, async (route) => {
      await chartMayDraw;
      await route.fallback();
    });
    await page.goto('about:blank');
    const asked = [];
    page.on('request', (r) => asked.push(new URL(r.url())));
    const named = (name) => asked.filter((u) => u.pathname.endsWith(`/venue/${name}`)).map((u) => u.search);
    await page.goto('/trade/futures');
    await expect.poll(() => named('markets')).toHaveLength(1);
    await expect.poll(() => named('candles'), { message: 'the last chart is asked for beside the market list' }).toEqual([chart]);
    await expect
      .poll(() => asked.some((u) => u.pathname.includes('lightweight-charts')), {
        message: 'the chart engine is asked for before any candle',
      })
      .toBe(true);
    await expect(canvas(page)).toBeHidden();
    const beforeAnswers = named('status').length;

    answer();
    await expect(page.getByTestId('perps-ticket')).toBeVisible();
    expect(beforeAnswers, 'one status read serves everyone who waits for it').toBe(1);
    await expect(page.getByTestId('perps-chart').getByTestId('perps-chart-interval').first()).toBeVisible();
    expect(named('candles'), 'the chart on the page waits for the candles asked for early').toEqual([chart]);
    drawChart();
    await expect(canvas(page)).toBeVisible();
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
