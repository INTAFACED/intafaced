import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { watchCharts } from '../testing/chart-readback.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Catches: a drawing that lands on other prices or times after another interval and back, or a set that takes a drawing with it; the anchors are plain numbers and only a browser places them.
test('desk at 1440x900: a set of indicators is saved and used again, and a line drawn by its key stays put across intervals', async ({
  page,
}) => {
  test.slow();
  await watchCharts(page);
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await routeDeskSettings(page, 'charts.templates');
  });

  const chart = page.getByTestId('perps-chart').first();
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached({ timeout: 60_000 });
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;
  const lines = () => plot.evaluate((el) => el.readDrawnLines().map((one) => one.lines[0].map(Math.round)));
  const width = (await plot.boundingBox()).width;
  const saved = [];
  page.on('request', (request) => {
    if (!request.url().includes('/preferences.set')) return;
    const { namespace, value } = JSON.parse(request.postData() ?? '{}');
    if (namespace === 'trade.desk.settings') saved.push(JSON.stringify(value));
  });
  const anchors = () => {
    const points = /"points":(\[[^\]]*\])/.exec(saved.at(-1) ?? '')?.[1];
    return points ? JSON.parse(points).map((one) => ({ time: one.time, price: Number(one.price) })) : null;
  };
  const drawnAt = () =>
    plot.evaluate((el) => {
      const [x1, y1, x2, y2] = el.readDrawnLines()[0].lines[0];
      const chart = window.__desk.charts.get(el);
      const candles = chart
        .panes()[0]
        .getSeries()
        .find((one) => one.seriesType() === 'Candlestick');
      const bars = candles.data();
      const step = bars.at(-1).time - bars.at(-2).time;
      const timeAt = (x) => {
        const n = chart.timeScale().coordinateToLogical(x);
        return bars[n]?.time ?? bars.at(-1).time + (n - bars.length + 1) * step;
      };
      return [
        [x1, y1],
        [x2, y2],
      ].map(([x, y]) => ({ time: timeAt(x), price: candles.coordinateToPrice(y) }));
    });
  const pickInterval = async (id) => {
    await chart.getByTestId('perps-chart-interval').click();
    await page.getByTestId(`perps-chart-interval-${id}`).click();
    await expect(chart.getByTestId('perps-chart-head-interval')).toHaveText(id);
  };

  await expect(chart.getByRole('timer')).toBeVisible();
  await expect.poll(() => plot.getAttribute('data-view-high')).toMatch(/^\d/);
  await shot('chart-open');

  await chart.getByTestId('perps-chart-studies').click();
  const menu = chart.getByTestId('perps-fly-studies');
  await menu.locator('[data-action="add-indicator"]').click();
  await page.getByRole('searchbox', { name: 'Search indicators' }).fill('simple moving');
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('button', { name: 'Simple moving average 20', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Save these as a set' }).click();
  await page.keyboard.type('TEST day');
  await page.keyboard.press('Enter');
  await expect(menu.getByTestId('indicator-set-said')).toContainText('“TEST day” saved.');
  await menu.getByRole('button', { name: 'Remove Simple moving average 20' }).click();
  await expect(menu.getByRole('button', { name: 'Simple moving average 20', exact: true })).toHaveCount(0);
  await menu.getByRole('button', { name: /^TEST day/ }).click();
  await expect(menu.getByRole('button', { name: 'Simple moving average 20', exact: true })).toBeVisible();
  await shot('indicator-sets');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page.keyboard.press('Alt+t');
  const bar = chart.getByTestId('perps-drawing-bar');
  await expect(bar).toContainText('Trend line');
  const box = await plot.boundingBox();
  const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const drag = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    await page.mouse.up();
  };
  await drag(at(0.3, 0.6), at(0.6, 0.45));
  await expect.poll(async () => (await lines()).length).toBe(1);
  const [first] = await lines();
  await bar.getByRole('button', { name: 'Green' }).click();
  await expect(bar.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true');
  await shot('drawing-chosen');

  const middle = ([x1, y1, x2, y2]) => [box.x + (x1 + x2) / 2, box.y + (y1 + y2) / 2];
  await page.mouse.click(...at(0.5, 0.2));
  await expect(bar).toHaveCount(0);
  const [mx, my] = middle(first);
  await drag([mx, my], [mx, my + 40]);
  await expect.poll(async () => Math.round((await lines())[0][1] - first[1])).toBe(40);
  const [moved] = await lines();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await lines())[0]).toEqual(first);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await lines())[0]).toEqual(moved);

  await shot('drawing-before-other-intervals');
  await expect.poll(async () => anchors()?.length).toBe(2);
  const [pixel] = await plot.evaluate((el) => [Math.abs(el.readPriceY(58000) - el.readPriceY(58001))]);
  await expect.poll(async () => Math.abs((await drawnAt())[0].price - anchors()[0].price) * pixel).toBeLessThan(1.5);
  const placed = anchors();
  for (const [id, minutes] of [
    ['1h', 60],
    ['4h', 240],
    ['5m', 5],
  ]) {
    await pickInterval(id);
    await expect.poll(async () => (await lines()).length, `the line on ${id}`).toBe(1);
    await expect
      .poll(async () => {
        const drawn = await drawnAt();
        const high = await plot.evaluate((el) => Math.abs(el.readPriceY(58000) - el.readPriceY(58001)));
        const away = drawn.map((one, i) => [
          Math.round(Math.abs(one.price - placed[i].price) * high),
          Math.floor(Math.abs(one.time - placed[i].time) / 60 / minutes),
        ]);
        return Math.max(...away.flat());
      }, `pixels off its prices, or candles off its times, on ${id}`)
      .toBeLessThanOrEqual(1);
    expect(anchors(), `the line's own times and prices on ${id}`).toEqual(placed);
  }
  await expect.poll(async () => Math.max(...(await lines())[0].map((at, i) => Math.abs(at - moved[i])))).toBeLessThanOrEqual(1);
  await shot('drawing-back-on-5m');

  await drag(at(0.45, 0.72), at(0.85, 0.72));
  const [, , before] = (await lines())[0];
  expect(before).toBeGreaterThan(moved[2] + 100);
  await pickInterval('15m');
  await expect.poll(async () => (await lines())[0][2]).toBeGreaterThan(width * 0.3);
  expect((await lines())[0][2]).toBeLessThan(width);

  await chart.getByTestId('perps-chart-drawings').click();
  await shot('drawing-menu');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(bar).toContainText('Trend line');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await lines()).length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await lines()).length).toBe(1);
});
