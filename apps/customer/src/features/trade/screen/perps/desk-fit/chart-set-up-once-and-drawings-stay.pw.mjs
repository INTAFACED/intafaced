import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900: a set of indicators is saved and used again, and a line drawn by its key stays put across intervals', async ({
  page,
}) => {
  test.slow();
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
  const anchors = () =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((one) => one.startsWith('charts-drawings:') && one.endsWith(':BTC-PERP'));
      return JSON.parse(localStorage.getItem(key)).drawings.map((one) => one.points);
    });
  const pricesDrawn = async () => {
    const [points] = await anchors();
    return plot.evaluate(
      (el, prices) => prices.map((price) => Math.round(el.readPriceY(price))),
      points.map((one) => Number(one.price)),
    );
  };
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
  await expect.poll(async () => (await lines())[0][1] - first[1]).toBeGreaterThan(30);
  const [moved] = await lines();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await lines())[0]).toEqual(first);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await lines())[0]).toEqual(moved);

  await shot('drawing-before-other-intervals');
  const placed = await anchors();
  expect(placed[0]).toHaveLength(2);
  for (const id of ['1h', '4h', '5m']) {
    await pickInterval(id);
    await expect.poll(async () => (await lines()).length, `the line on ${id}`).toBe(1);
    expect(await anchors(), `the line's own times and prices on ${id}`).toEqual(placed);
    await expect
      .poll(async () => {
        const [, y1, , y2] = (await lines())[0];
        const [p1, p2] = await pricesDrawn();
        return Math.max(Math.abs(y1 - p1), Math.abs(y2 - p2));
      }, `the line drawn at its prices on ${id}`)
      .toBeLessThanOrEqual(1);
  }
  await expect.poll(async () => Math.max(...(await lines())[0].map((at, i) => Math.abs(at - moved[i])))).toBeLessThanOrEqual(1);
  await shot('drawing-back-on-5m');

  await drag(at(0.2, 0.85), at(0.6, 0.85));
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
