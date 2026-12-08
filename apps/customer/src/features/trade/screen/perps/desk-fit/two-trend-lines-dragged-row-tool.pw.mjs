import { routeDeskSettings, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Drawing on the perp desk's chart by hand: with Continuous draw on, two trend lines in two drags, the tool picked once.
// The chart holds still while a line is drawn, and once Escape has put the tool down a finger pans it.
test('desk at 1440x900: two trend lines are dragged in a row with the tool picked once, and touch pans with no tool on', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const page = await context.newPage();
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  await chart.getByTestId('perps-chart-drawings').click();
  const tools = chart.getByTestId('perps-drawing-tools');
  await tools.getByRole('button', { name: 'Continuous draw', exact: true }).click();
  await tools.getByRole('button', { name: 'Lines', exact: true }).click();
  const trend = tools.getByRole('button', { name: 'Trend line', exact: true });
  await trend.click();

  const box = await plot.boundingBox();
  const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  /** Each drawing's first painted line, in the chart's own pixels: where it moves, the chart moved. */
  const lines = () => plot.evaluate((el) => el.readDrawnLines().map((d) => d.lines[0].map(Math.round)));
  const mouseDrag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
  };
  await mouseDrag(at(0.15, 0.3), at(0.3, 0.45));
  await expect(tools.locator('[data-drawing-id][data-kind="trend"]')).toHaveCount(1);
  // The list shows a drawing before the chart paints it on its next frame: its lines are read once they are drawn.
  await expect.poll(async () => (await lines()).length).toBe(1);
  const [first] = await lines();
  await mouseDrag(at(0.35, 0.6), at(0.5, 0.4));
  await expect(tools.locator('[data-drawing-id][data-kind="trend"]')).toHaveCount(2);
  await expect(trend).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await lines()).length).toBe(2);
  // Each line runs from the press to the release, to the nearest bar, and the second drag moved nothing.
  const drawn = await lines();
  expect(drawn[0]).toEqual(first);
  const bar = box.width / 20;
  for (const [line, from, to] of [
    [drawn[0], at(0.15, 0.3), at(0.3, 0.45)],
    [drawn[1], at(0.35, 0.6), at(0.5, 0.4)],
  ]) {
    expect(Math.abs(line[0] + box.x - from.x)).toBeLessThan(bar);
    expect(Math.abs(line[1] + box.y - from.y)).toBeLessThan(3);
    expect(Math.abs(line[2] + box.x - to.x)).toBeLessThan(bar);
    expect(Math.abs(line[3] + box.y - to.y)).toBeLessThan(3);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/two-trends-1440.png` });

  // No tool on: a finger drawn across the plot pans it, and draws nothing.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await chart.getByTestId('perps-chart-drawings').click();
  await expect(trend).toHaveAttribute('aria-pressed', 'false');
  const touch = await context.newCDPSession(page);
  const finger = (type, point) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  const [from, to] = [at(0.2, 0.8), at(0.4, 0.8)];
  await finger('touchStart', from);
  for (let i = 1; i <= 8; i += 1) await finger('touchMove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y });
  await finger('touchEnd');
  await expect.poll(async () => (await lines())[0][0]).toBeGreaterThan(first[0] + 20);
  await expect(tools.locator('[data-drawing-id]')).toHaveCount(2);
  await context.close();
});
