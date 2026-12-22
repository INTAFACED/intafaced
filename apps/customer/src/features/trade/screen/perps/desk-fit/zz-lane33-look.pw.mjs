import { test } from '@playwright/test';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';

useDemoNode();

const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
for (const [width, height] of SIZES) {
  test(`look ${width} layouts`, async ({ page }) => {
    test.setTimeout(240_000);
    await openLinkedDesk(page, width, height, () => routeChartMarkets(page));
    await shot(page, `l33-summit-${width}`);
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
