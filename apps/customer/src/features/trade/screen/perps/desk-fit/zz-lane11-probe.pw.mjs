import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
const drawn = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
const shots = process.env.PERPS_FIT_SHOTS;
const names = async (page, name) => writeFileSync(`${shots}/aria-${name}.txt`, await page.locator('body').ariaSnapshot());

test('probe: names of the desk', async ({ page }) => {
  test.setTimeout(240_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), '/trade/spot/PURR-USDC');
  await expect(page.getByTestId('dk-form')).toBeVisible();
  await drawn(page);
  await names(page, 'plain');
  await page.screenshot({ path: `${shots}/probe-desk-1440.png` });
  const account = page.locator('section.pd-panel[data-type="account"]').first();
  const ticket = page.locator('section.pd-panel[data-type="order-entry"]').first();
  await ticket.getByRole('button', { name: 'More order options' }).click();
  for (const fold of await account.locator('details > summary').all()) await fold.click();
  await drawn(page);
  await names(page, 'open');
  await page.setViewportSize({ width: 1440, height: 2600 });
  await drawn(page);
  await account.screenshot({ path: `${shots}/probe-account-open.png` });
  await ticket.screenshot({ path: `${shots}/probe-ticket-more-tall.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('dk-open-dom').click();
  await expect(page.getByRole('region', { name: 'Depth of market' })).toBeVisible();
  await drawn(page);
  await names(page, 'dom');
  await page.screenshot({ path: `${shots}/probe-dom-1440.png` });
});
