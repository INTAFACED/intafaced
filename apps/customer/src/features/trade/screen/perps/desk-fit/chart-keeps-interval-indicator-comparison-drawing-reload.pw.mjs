import { connectDeskWallet, openDesk, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13324: a chart arranged on the perp desk is the chart the next visit opens. At a 1440x900 computer the person picks
// 1h, adds an indicator, compares BTC-PERP with ETH-PERP and draws a trend line; a reload brings back all four, the line at
// the same times and prices. Taking the indicator, the comparison and the line off holds across another reload. The
// account's desk settings record is answered in memory, so what the desk wrote is what it reads after the reload.
test('desk at 1440x900: the chart keeps its interval, indicator, comparison and trend line across a reload, and their removal across another', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await routeChartMarkets(page);
  });
  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  const studiesKey = chart.getByRole('button', { name: 'Indicators', exact: true });
  const compareKey = chart.getByRole('button', { name: 'Comparisons', exact: true });
  const drawingsKey = chart.getByRole('button', { name: 'Drawing tools', exact: true });
  const intervalKey = chart.getByRole('button', { name: /^Interval: .+\. Pick another$/ });
  const smaLabel = chart
    .getByTestId('study-price-labels')
    .locator('p')
    .filter({ hasText: /^SMA 20/ });
  const comparedRow = page.getByRole('button', { name: 'Remove ETH-PERP', exact: true });
  const trendRows = page.getByTestId('perps-drawing-tools').locator('[data-drawing-id][data-kind="trend"]');
  const reload = async () => {
    await page.reload();
    await connectDeskWallet(page);
    await expect(plot.locator('canvas').first()).toBeAttached();
  };
  const open = async (key) => {
    if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
  };
  const shut = async (key) => {
    if ((await key.getAttribute('aria-expanded')) === 'true') await key.click();
  };

  // 1h.
  await intervalKey.click();
  await page.getByRole('menuitemradio', { name: '1 hour', exact: true }).click();
  await expect(intervalKey).toHaveAccessibleName('Interval: 1h. Pick another');

  // One indicator.
  await open(studiesKey);
  await page.getByRole('button', { name: 'Add indicator', exact: true }).click();
  await page.getByRole('button', { name: 'Add Simple moving average', exact: true }).click();
  await expect(smaLabel).toHaveCount(1);
  await page.keyboard.press('Escape');
  await shut(studiesKey);

  // A comparison with ETH-PERP.
  await open(compareKey);
  await page.getByRole('button', { name: 'Add symbol', exact: true }).click();
  await page.getByRole('textbox', { name: 'Find a market to compare' }).fill('ETH');
  await page.getByRole('button', { name: 'ETH-PERP', exact: true }).click();
  await expect(comparedRow).toBeVisible();
  await shut(compareKey);

  // A trend line, dragged across the plot.
  await open(drawingsKey);
  const tools = chart.getByTestId('perps-drawing-tools');
  await tools.getByRole('button', { name: 'Lines', exact: true }).click();
  await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await expect(trendRows).toHaveCount(1);
  const where = (await trendRows.getByTestId('drawing-points').textContent()).trim();
  // Two points, each a time and a price.
  expect(where).toMatch(/^.+ · [\d.]+ \| .+ · [\d.]+$/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await shut(drawingsKey);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-kept-before-1440.png` });

  // The reload brings back all four, the line at the same times and prices.
  await reload();
  await expect(intervalKey).toHaveAccessibleName('Interval: 1h. Pick another');
  await expect(smaLabel).toHaveCount(1);
  await open(compareKey);
  await expect(comparedRow).toBeVisible();
  await shut(compareKey);
  await open(drawingsKey);
  await expect(trendRows).toHaveCount(1);
  await expect(trendRows.getByTestId('drawing-points')).toHaveText(where);
  await expect.poll(() => plot.evaluate((el) => el.readDrawnLines?.().length ?? 0)).toBe(1);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/chart-kept-after-1440.png` });

  // The line, the comparison and the indicator taken off.
  await trendRows.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(trendRows).toHaveCount(0);
  await shut(drawingsKey);
  await open(compareKey);
  await comparedRow.click();
  await expect(comparedRow).toHaveCount(0);
  await shut(compareKey);
  await open(studiesKey);
  await page.getByRole('button', { name: /^Simple moving average/ }).click();
  await page.getByRole('button', { name: 'Remove study', exact: true }).click();
  await expect(smaLabel).toHaveCount(0);
  await shut(studiesKey);

  // Another reload: all three stay off, the interval still 1h.
  await reload();
  await expect(intervalKey).toHaveAccessibleName('Interval: 1h. Pick another');
  await expect(chart.getByTestId('study-price-labels').locator('p')).toHaveCount(0);
  await open(compareKey);
  await expect(page.getByRole('button', { name: 'Add symbol', exact: true })).toBeVisible();
  await expect(comparedRow).toHaveCount(0);
  await shut(compareKey);
  await open(drawingsKey);
  await expect(page.getByTestId('perps-drawing-tools').locator('[data-drawing-id]')).toHaveCount(0);
  expect(await plot.evaluate((el) => el.readDrawnLines?.().length ?? 0)).toBe(0);
});
