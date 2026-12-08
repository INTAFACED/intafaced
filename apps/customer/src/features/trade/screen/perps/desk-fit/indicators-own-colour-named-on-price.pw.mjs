import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13389: the lines over the price were nearly all one colour and nothing named them.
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
    /^SMA 20\s*[\d.]+$/,
    /^EMA 20\s*[\d.]+$/,
    /^VWAP\s*[\d.]+$/,
    /^BB 20 2\s*Upper [\d.]+\s*Middle [\d.]+\s*Lower [\d.]+$/,
  ]);
  const named = await labels.locator('.st-pane-label-name').evaluateAll((all) => all.map((el) => getComputedStyle(el).color));
  expect(new Set(named).size, named.join(' ')).toBe(4);
  // Beside the Volume label, not over it, and inside the price scale.
  const boxes = await Promise.all([
    chart.getByTestId('perps-chart-volume').boundingBox(),
    chart.getByTestId('study-price-labels').boundingBox(),
  ]);
  expect(boxes[1].x).toBeGreaterThanOrEqual(boxes[0].x + boxes[0].width);

  // The settings list: each colour by name, drawn in that colour.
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
