import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
const drawn = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
const shots = process.env.PERPS_FIT_SHOTS;

test('probe: the phone', async ({ page }) => {
  test.setTimeout(180_000);
  await openDesk(page, 390, 844, () => routeChartMarkets(page), '/trade/spot/PURR-USDC');
  const names = await page.getByTestId('perps-phone-tabs').getByRole('button').allTextContents();
  for (const name of names) {
    await showPart(page, name);
    await drawn(page);
    await page.screenshot({ path: `${shots}/phone-${name.replace(/\W+/g, '')}.png`, fullPage: true });
  }
  expect(names.length).toBeGreaterThan(2);
});
