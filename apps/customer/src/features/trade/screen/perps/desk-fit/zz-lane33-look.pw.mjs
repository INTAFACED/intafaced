import { test } from '@playwright/test';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';

useDemoNode();

const SIZES = [
  [1440, 900],
  [1710, 985],
  [2560, 1440],
  [5120, 1440],
];
for (const [width, height] of SIZES) {
  test(`look ${width} layouts`, async ({ page }) => {
    test.setTimeout(240_000);
    await openLinkedDesk(page, width, height, () => routeChartMarkets(page));
    await shot(page, `l33-summit-${width}`);
    const depth = page.getByTestId('perps-depth');
    await depth.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l33-book-${width}.png` });
    await depth.locator('[data-best] .dp-pick').first().hover();
    await depth.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l33-book-aim-${width}.png` });
    await page.mouse.move(1, 1);
    const own = depth.getByTestId('perps-book-own-orders');
    if (await own.count()) {
      await own.click();
      await page.waitForTimeout(300);
      await shot(page, `l33-book-orders-${width}`);
      await page.keyboard.press('Escape');
    }
    const toggle = page.getByTestId('venue-book-tape-toggle').first();
    if (await toggle.isVisible()) {
      await toggle.click();
      await page.waitForTimeout(500);
      await page.getByTestId('perps-chart').screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l33-chartbook-${width}.png` });
      await page.getByTestId('venue-book-tape').getByRole('tab', { name: 'Last trades' }).click();
      await page.waitForTimeout(300);
      await page.getByTestId('venue-book-tape').screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l33-charttape-${width}.png` });
      await toggle.click();
    }
    for (const name of ['Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options']) {
      await page.getByTestId('perps-layouts').getByRole('button', { name, exact: true }).click();
      await settled(page);
      await page.waitForTimeout(600);
      await shot(page, `l33-${name.toLowerCase().replace(/\W+/g, '-')}-${width}`);
    }
  });
  test(`look ${width} spot`, async ({ page }) => {
    test.setTimeout(180_000);
    await openDesk(page, width, height, () => routeChartMarkets(page), '/trade/spot/PURR-USDC');
    await settled(page);
    await page.waitForTimeout(800);
    await shot(page, `l33-spot-${width}`);
  });
}
test('look 1440 pops', async ({ page }) => {
  test.setTimeout(240_000);
  await openLinkedDesk(page, 1440, 900, () => routeChartMarkets(page));
  const steps = [
    ['gallery', () => page.getByTestId('perps-panel-add').click()],
    ['chooser', () => page.getByTestId('perps-layout-add').click()],
    ['link', () => page.locator('[data-testid="perps-chart"] .pd-link-key').click()],
    ['watchlist-menu', () => page.getByTestId('perps-watchlist-switch').click()],
    ['panel-menu', () => page.locator('[data-type="depth"] .chrome-btn').first().click()],
    ['account-menu', () => page.locator('[data-type="account"] .chrome-btn').first().click()],
  ];
  for (const [name, go] of steps) {
    await go().catch((why) => console.log(name, String(why).slice(0, 200)));
    await page.waitForTimeout(500);
    await shot(page, `l33-pop-${name}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
});
