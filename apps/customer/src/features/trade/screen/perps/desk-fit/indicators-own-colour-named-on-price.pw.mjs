import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk: four indicators over the price each have their own colour, name and value there, and the settings list shows colours', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  const chart = page.getByTestId('perps-chart');
  for (const name of ['Simple moving average', 'Exponential moving average', 'Volume-weighted average price', 'Bollinger Bands']) {
    if (!(await page.locator('[data-action="add-indicator"]').isVisible())) await chart.getByTestId('perps-chart-studies').click();
    await page.locator('[data-action="add-indicator"]').click();
    await page.getByRole('button', { name: `Add ${name}`, exact: true }).click();
  }

  const labels = chart.getByTestId('study-price-labels').locator('p');
  await expect(labels).toHaveText([
    /^SMA 20\s*[\d,.]+$/,
    /^EMA 20\s*[\d,.]+$/,
    /^Session VWAP\s*[\d,.]+$/,
    /^BB 20 2\s*Middle [\d,.]+\s*\+2 values$/,
  ]);
  const rest = labels.last().getByRole('button', { name: '+2 values' });
  const values = chart.getByTestId('study-price-labels').getByRole('listitem');
  await rest.focus();
  await expect(values).toHaveText([/^Upper [\d,.]+$/, /^Lower [\d,.]+$/]);
  await page.keyboard.press('Escape');
  await expect(rest).toBeFocused();
  await expect(values).toHaveCount(0);
  const marks = await labels.locator('.st-pane-label-mark').evaluateAll((all) =>
    all.map((el) => {
      const box = el.getBoundingClientRect();
      return { colour: getComputedStyle(el).backgroundColor, x: box.x, wide: box.width, tall: box.height, mid: box.y + box.height / 2 };
    }),
  );
  expect(new Set(marks.map((one) => one.colour)).size, JSON.stringify(marks)).toBe(4);
  const volume = await chart.getByTestId('perps-chart-volume').boundingBox();
  for (const [n, mark] of marks.entries()) {
    expect([mark.wide, mark.tall]).toEqual([2, 10]);
    expect(Math.abs(mark.x - volume.x), JSON.stringify({ volume, mark })).toBeLessThanOrEqual(0.5);
    expect(Math.abs(mark.mid - (n === 0 ? volume.y + volume.height / 2 : marks[n - 1].mid) - 20)).toBeLessThanOrEqual(0.5);
  }

  const first = labels.first();
  const keys = first.locator('.st-pane-label-keys');
  expect((await keys.boundingBox()).width).toBe(0);
  await first.hover();
  await expect.poll(async () => (await keys.boundingBox()).width).toBe(72);
  for (const key of await keys.getByRole('button').all()) {
    const box = await key.boundingBox();
    expect([box.width, box.height]).toEqual([24, 24]);
  }
  if (process.env.PERPS_FIT_SHOTS) await chart.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/indicator-legend-keys.png` });
  await keys.getByRole('button', { name: /^Hide Simple moving average 20 on / }).click();
  await expect(first).toHaveText(/^SMA 20$/);
  await keys.getByRole('button', { name: /^Show Simple moving average 20 on / }).focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveText(/^SMA 20\s*[\d,.]+$/);

  await page.getByRole('button', { name: /^Simple moving average/ }).click();
  const list = page.getByRole('combobox', { name: 'Colour' });
  const shot = process.env.PERPS_FIT_SHOTS;
  await list.click();
  if (shot) await page.screenshot({ path: `${shot}/indicator-colours.png` });
  const offered = await list.locator('option').evaluateAll((all) => all.map((el) => getComputedStyle(el).color));
  expect(new Set(offered).size, offered.join(' ')).toBe(offered.length);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  if (shot) await page.screenshot({ path: `${shot}/indicator-labels.png` });
});
