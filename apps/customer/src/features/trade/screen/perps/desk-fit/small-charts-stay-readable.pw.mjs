import { expect, test } from '@playwright/test';
import { openDesk, routeDayTicker, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { holdsStopAndTarget, readChartLibrary, readCharts, savedDeskOf } from '../testing/many-charts.test-util.mjs';

useDemoNode();

const WINDOWS = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/small-charts-${name}.png` }) : undefined;

async function openCharts(page, count, [width, height]) {
  await readChartLibrary(page);
  await openDesk(page, width, height, async () => {
    await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(count));
    await routeDayTicker(page);
    await holdsStopAndTarget(page, { stop: 0.985, target: 1.01 });
  });
  const mains = page.getByTestId('venue-chart');
  await expect(mains).toHaveCount(count);
  for (let n = 0; n < count; n += 1) {
    await expect(mains.nth(n).getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    await expect(mains.nth(n).getByTestId('candle-countdown')).toBeAttached();
  }
  await expect(mains.first().getByTestId('chart-account-line').first()).toBeAttached();
}
const settled = async (page) => {
  let last = '';
  await expect
    .poll(async () => {
      const was = last;
      last = JSON.stringify(await readCharts(page));
      return last === was;
    })
    .toBe(true);
  return JSON.parse(last);
};
const faultsOf = (charts) => charts.flatMap(({ size, market, faults }) => faults.map((fault) => `${market} ${size.join('x')}: ${fault}`));

for (const [width, height] of WINDOWS)
  for (const count of [1, 2, 4, 9, 16])
    // Catches: a small chart that loses its market's name, or prints its foot, tags or keys over its axes and each other; where a part lands is known only once the browser has laid it out, and every other check opens one large chart.
    test(`desk at ${width}: ${count} charts each show their market and last price, and no part covers another`, async ({ page }) => {
      await openCharts(page, count, [width, height]);
      const charts = await settled(page);
      await shot(page, `${count}-at-${width}`);
      test.info().annotations.push({ type: 'charts', description: JSON.stringify(charts) });
      expect(faultsOf(charts)).toEqual([]);
    });

const SIZES = [
  [760, 560],
  [640, 420],
  [640, 375],
  [640, 361],
  [640, 250],
  [520, 420],
  [470, 300],
  [452, 420],
  [444, 420],
  [436, 420],
  [428, 420],
  [420, 262],
  [400, 420],
  [317, 335],
  [317, 250],
  [280, 420],
  [280, 200],
  [228, 146],
];
const GOES_FIRST = ['range row', 'Long or Short key', 'readout', 'countdown', 'last tag', 'price axis'];
const NAMES_ITS_STOP_FROM = [300, 220];

// Catches: a size between the usual ones where parts of the chart cover each other, or a chart that drops its Long key before its ranges; sizes come from dragging an edge, which no type or saved layout names.
test('desk at 1440: at any size down to 228 x 146 a chart keeps its name and price, and gives up its parts in one order', async ({
  page,
}) => {
  await openCharts(page, 1, WINDOWS[0]);
  const panel = page.getByTestId('perps-chart');
  const faults = [];
  const sameTier = new Set();
  for (const [width, height] of SIZES) {
    await panel.evaluate((el, size) => Object.assign(el.style, { inlineSize: `${size[0]}px`, blockSize: `${size[1]}px` }), [width, height]);
    await expect.poll(async () => (await readCharts(page))[0].size).toEqual([width, height]);
    const [chart] = await settled(page);
    faults.push(...faultsOf([chart]));
    if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/small-chart-${width}x${height}.png` });
    const kept = GOES_FIRST.map((part) => chart.parts.includes(part));
    if (kept.indexOf(true) !== -1 && kept.lastIndexOf(false) > kept.indexOf(true)) faults.push(`${width}x${height} keeps ${chart.parts}`);
    if (!chart.parts.some((part) => ['order tag', 'edge tag', 'order ticks'].includes(part)))
      faults.push(`${width}x${height} says no order`);
    const names = width >= NAMES_ITS_STOP_FROM[0] && height >= NAMES_ITS_STOP_FROM[1];
    if (names && !chart.named.some((text) => /Stop [\d,.]+$/.test(text))) faults.push(`${width}x${height} names no stop: ${chart.named}`);
    if (width > 424 && width < 460 && height === 420) sameTier.add(chart.parts.join());
  }
  expect(faults).toEqual([]);
  expect([...sameTier], 'eight pixels more or less change no part').toHaveLength(1);
});

// Catches: a small chart whose drawing, indicator or interval keys are gone with no other way to reach them; the menu holds them only while the browser's own layout leaves the keys out.
test('desk at 1440: a small chart’s panel menu opens its tools and changes its interval, by keyboard too', async ({ page }) => {
  await openCharts(page, 16, WINDOWS[0]);
  const chart = page.getByTestId('perps-chart').first();
  const menu = chart.getByRole('button', { name: 'Panel menu' });
  await expect(chart.getByTestId('perps-chart-studies')).toBeHidden();
  await menu.click();
  await page.getByTestId('perps-chart-menu-studies').click();
  await expect(chart.getByRole('dialog', { name: 'Indicators' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart.getByRole('dialog', { name: 'Indicators' })).toBeHidden();
  await expect(menu).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('perps-chart-menu-interval-5m')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('perps-chart-menu-interval-1h').press('Enter');
  await expect(chart.getByTestId('perps-chart-head-interval')).toHaveText('1h');
});
