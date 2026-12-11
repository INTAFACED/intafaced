import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: with nine indicators on, the Indicators menu brings its templates, values and panes into view (#13391)', async ({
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
  await page.getByTestId('perps-chart').getByTestId('perps-chart-studies').click();
  const menu = page.getByTestId('perps-fly-studies');
  const rows = menu.locator('.lo-fly-row--plain');
  const had = await rows.count();
  for (let added = 1; added <= 9; added += 1) {
    await menu.locator('[data-action="add-indicator"]').click();
    await page.getByRole('button', { name: 'Add Relative Strength Index' }).click();
    await expect(rows).toHaveCount(had + added);
  }
  const list = menu.locator('.lo-fly-list');
  await list.evaluate((el) => el.scrollTo(0, 0));
  const before = await menu.boundingBox();
  await menu.getByRole('button', { name: 'Templates, values and panes' }).click();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/indicators-folder.png` });
  // The section starts at the top of the list's own window, and only the list moved.
  const gap = () => list.evaluate((el) => el.querySelector('.st-managed').getBoundingClientRect().top - el.getBoundingClientRect().top);
  await expect.poll(gap).toBeGreaterThanOrEqual(-1);
  await expect.poll(gap).toBeLessThanOrEqual(1);
  expect(await menu.boundingBox()).toEqual(before);
});
