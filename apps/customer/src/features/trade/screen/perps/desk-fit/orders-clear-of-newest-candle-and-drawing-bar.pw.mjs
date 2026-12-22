import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { readChart, watchCharts } from '../testing/chart-readback.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const STOP = '57900';
const TARGET = '59700';
const ABOVE_THE_VIEW = '66000';

async function manyOrders(page) {
  await page.route(/\/api\/v1\/venue\/orders\/open/, (route) => {
    const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const [one] = answer.json.value;
    let id = 920000;
    const add = (side, price, amount, extra = {}) => {
      id += 1;
      const venueClientOrderId = `0x${String(id).padStart(32, '0')}`;
      return { ...one, venueOrderId: String(id), venueClientOrderId, side, price, amount, remaining: amount, ...extra };
    };
    const exit = (price, role, type) =>
      add('sell', price, '0.25', {
        type,
        reduceOnly: true,
        trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
      });
    const value = [
      ...answer.json.value,
      add('buy', '58760', '0.05'),
      add('buy', '58700', '0.05'),
      add('buy', '58640', '0.1'),
      add('sell', '58930', '0.04'),
      add('sell', '59010', '0.05'),
      add('sell', ABOVE_THE_VIEW, '0.02'),
      exit(STOP, 'stop_loss', 'stop_market'),
      exit(TARGET, 'take_profit', 'take_profit_market'),
    ];
    return route.fulfill({ status: 200, json: { ...answer.json, value } });
  });
}

const channel = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const light = (rgb) => {
  const [r, g, b] = rgb.match(/[\d.]+/g).map((one) => channel(Number(one) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
const over = (a, b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: order tags over the newest candles, a stop or target with no line on the price scale, or the drawing bar over an order's label; each place is worked out from painted widths, which no type, lint or unit test measures.
  test(`desk at ${width}: the newest candle, the stop, the target and every order stay readable at each interval and with the drawing bar open`, async ({
    page,
  }) => {
    test.slow();
    await watchCharts(page);
    await openDesk(page, width, height, async () => {
      await routeDeskSettings(page);
      await routeDeskSettings(page, 'charts.templates');
      await manyOrders(page);
    });
    const chart = page.getByTestId('perps-chart').first();
    const plot = chart.getByTestId('pc-host');
    await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
    await expect(chart.getByTestId('exit-line-stop')).toBeVisible();
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/orders-${name}-${width}.png` }) : undefined;
    const read = () => readChart(plot);
    const measured = [];
    const newestIsClear = async (when) => {
      const covering = ({ newest, tags }) => tags.filter((tag) => tag.left < newest - 0.5).map((tag) => tag.text);
      await expect.poll(async () => covering(await read()), { message: `tags over the newest candle ${when}` }).toEqual([]);
      const { newest, tags, edge, last, clock, width: across } = await read();
      expect(tags.length + edge.length, `tags drawn ${when}`).toBeGreaterThan(4);
      const nearest = Math.min(...tags.map((tag) => tag.left));
      expect(across - newest, `the room ${when}`).toBeGreaterThan(40);
      expect(across - newest, `the room ${when}`).toBeLessThan(88);
      expect(last && clock, `the last price and its clock ${when}`).toBeTruthy();
      const beside = [...edge, ...tags, { ...last, text: 'the last price' }, { ...clock, text: 'its clock' }];
      const covered = beside.flatMap((one, n) =>
        beside
          .slice(n + 1)
          .filter((two) => over(one, two))
          .map((two) => `${one.text} on ${two.text}`),
      );
      expect(covered, `labels on each other ${when}`).toEqual([]);
      measured.push(
        `${when}: newest ends at ${Math.round(newest)}, nearest tag starts at ${Math.round(nearest)}, plot ${Math.round(across)}`,
      );
    };
    const pickInterval = async (id) => {
      await chart.getByTestId('perps-chart-interval').click();
      await page.getByTestId(`perps-chart-interval-${id}`).click();
      await expect(chart.getByTestId('perps-chart-head-interval')).toHaveText(id);
    };

    await newestIsClear('on opening');
    const { edge: beyond, paneHeight } = await read();
    for (const tag of beyond) {
      const fromEdge = Math.min(paneHeight - tag.bottom, tag.top);
      expect(fromEdge, `${tag.text}, from the edge it lies past`).toBeLessThan(110);
    }
    await shot('open');
    const { lines, tags, edge, crosshair } = await read();
    for (const [title, price, figure] of [
      ['Stop 0.25', STOP, '57,900'],
      ['Target', TARGET, '59,700'],
    ]) {
      expect(lines.map((one) => one.price)).toContain(Number(price));
      expect([...tags, ...edge].map((tag) => tag.text).join('|')).toMatch(new RegExp(`${title} ${figure}(\\.0+)?(\\||$)`));
    }
    await expect(chart.getByTestId('chart-account-line').filter({ hasText: /^Stop 0\.25 at 57,900$/ })).toHaveCount(1);
    await expect(chart.getByTestId('chart-account-line').filter({ hasText: /^Target at 59,700$/ })).toHaveCount(1);
    for (const tag of [...tags, ...edge])
      expect(contrast(tag.ground, tag.ink), `${tag.text}, ${tag.ink} on ${tag.ground}`).toBeGreaterThan(4.5);
    expect(tags.filter((tag) => /^(Buy|Sell|\d+ (buys|sells))/.test(tag.text)).map((tag) => tag.ink)).not.toContain(
      tags.find((tag) => tag.kind === 'entry')?.ink,
    );
    expect(crosshair, 'the library writes no price of its own at the pointer').toEqual([false, false]);
    await expect(chart.getByRole('timer')).toHaveText(/^\d\d:\d\d$/);
    const box = await plot.boundingBox();
    const beforeLast = async (fy) => {
      await page.mouse.move(box.x + box.width * 0.35, box.y + fy, { steps: 3 });
      await expect(chart.getByTestId('chart-quote-price')).toBeVisible();
      const { quote, last, clock, tags: named } = await read();
      expect(quote.map((one) => one.text)).toEqual([expect.stringMatching(/^\d\d,\d{3}/), expect.stringMatching(/\d\d:\d\d/)]);
      expect(quote.map((one) => Math.round(one.bottom - one.top))).toEqual([20, 20]);
      expect(Math.abs((quote[0].top + quote[0].bottom) / 2 - fy), 'the price stays at the pointer’s height').toBeLessThan(1.5);
      expect([last, clock, ...named].filter((one) => over(one, quote[0])).map((one) => one.text)).toEqual([]);
      const bell = await chart.getByTestId('perps-alert-at-pointer').boundingBox();
      expect(Math.abs(quote[0].left - 4 - (bell.x + bell.width - box.x)), 'one bell, just outside it').toBeLessThan(1.5);
    };
    await beforeLast(Math.round(box.height * 0.55));
    await shot('crosshair');
    const live = (await read()).last;
    await beforeLast(Math.round((live.top + live.bottom) / 2) + 6);
    await shot('crosshair-at-the-last-price');

    for (const id of ['15m', '1h', '4h', '5m']) {
      await pickInterval(id);
      await newestIsClear(`on ${id}`);
      if (id === '1h') await shot('on-1h');
    }
    await page.setViewportSize({ width: width - 180, height: height - 100 });
    await newestIsClear('in a smaller window');
    await shot('smaller-window');
    await page.setViewportSize({ width, height });
    await newestIsClear('back at full size');

    await page.keyboard.press('Alt+t');
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    await page.mouse.move(...at(0.2, 0.7));
    await page.mouse.down();
    await page.mouse.move(...at(0.5, 0.5), { steps: 6 });
    await page.mouse.up();
    const bar = chart.getByTestId('perps-drawing-bar');
    await expect(bar.getByRole('button', { name: 'Green' })).toBeVisible();
    const hiddenOrders = ({ bar: open, edge, tags: named, handles }) =>
      [...edge, ...handles, ...named].filter((label) => over(label, open)).map((label) => label.text);
    const shown = (all) => all.edge.map((tag) => tag.text).join();
    await expect.poll(async () => hiddenOrders(await read())).toEqual([]);
    expect(shown(await read())).toContain('↑ Sell 0.02 66,000');
    await shot('drawing-bar-open');
    await chart.evaluate((el) => Object.assign(el.style, { inlineSize: '430px' }));
    await expect.poll(async () => (await read()).width).toBeLessThan(400);
    await expect.poll(async () => hiddenOrders(await read()), { message: 'labels under the bar in a narrow chart' }).toEqual([]);
    await shot('drawing-bar-open-narrow');
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    await chart.evaluate((el) => el.style.removeProperty('inline-size'));
    await expect.poll(async () => shown(await read())).toContain('↑ Sell 0.02 66,000');
    test.info().annotations.push({ type: 'room', description: measured.join('\n') });
    console.log(measured.join('\n'));
  });

// Catches: a chart scrolled back thrown to another time when its time axis is dragged, now that the room at its end is kept in pixels; only the real library in a browser zooms.
test('desk at 1440: dragging the time axis of a chart scrolled back keeps the time at its right edge', async ({ page }) => {
  await watchCharts(page);
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await manyOrders(page);
  });
  const plot = page.getByTestId('perps-chart').first().getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  await readChart(plot);
  await plot.evaluate((el) => window.__desk.charts.get(el).timeScale().scrollToPosition(-120, false));
  const before = await readChart(plot);
  expect(before.newest).toBeGreaterThan(before.width);
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + 150, box.y + box.height - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 270, box.y + box.height - 10, { steps: 5 });
  await page.mouse.up();
  const after = await readChart(plot);
  expect(Math.abs(after.barSpacing - before.barSpacing)).toBeGreaterThan(1);
  expect(Math.abs(after.until - before.until)).toBeLessThanOrEqual(2 * 300);
});

// Catches: orders that push the candles left again, so the newest one jumps each time an order opens or closes; where the last candle lands is known only to the painted chart.
test('desk at 1440: the newest candle stands in the same place with many orders and with none', async ({ page }) => {
  await watchCharts(page);
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await manyOrders(page);
  });
  const plot = page.getByTestId('perps-chart').first().getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  await expect(page.locator('[data-testid="chart-tag"]:visible').first()).toBeVisible();
  const many = await readChart(plot);
  await page.route(/\/api\/v1\/venue\/orders\/open/, (route) => {
    const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ status: 200, json: { ...answer.json, value: [] } });
  });
  await page.reload();
  await expect(page.locator('[data-testid="chart-tag"]:visible').filter({ hasText: /^(Buy|Sell)/ })).toHaveCount(0);
  await expect(page.locator('[data-testid="chart-tag"]:visible').first()).toBeVisible();
  const none = await readChart(plot);
  expect(Math.abs(none.newest - many.newest)).toBeLessThan(0.5);
  expect(none.barSpacing).toBeCloseTo(many.barSpacing, 3);
});
