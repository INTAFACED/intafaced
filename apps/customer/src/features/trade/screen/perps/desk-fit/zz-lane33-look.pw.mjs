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
      await page.getByTestId('venue-book-tape').first().getByRole('tab', { name: 'Last trades' }).click();
      await page.waitForTimeout(300);
      await page
        .getByTestId('venue-book-tape')
        .first()
        .screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l33-charttape-${width}.png` });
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
    ['link', () => page.locator('[data-testid="perps-chart"] .pd-link-key').first().click()],
    ['watchlist-menu', () => page.getByTestId('perps-watchlist-switch').click()],
    ['panel-menu', () => page.locator('[data-type="depth"] .chrome-btn').first().click()],
    ['book-group', () => page.locator('[data-type="depth"] [data-testid="perps-book-group"]').first().click()],
    ['book-show', () => page.locator('[data-type="depth"] [data-testid="perps-book-show"]').first().click()],
    ['interval', () => page.getByTestId('perps-chart-interval').first().click()],
    ['account-menu', () => page.locator('[data-type="account"] .chrome-btn').first().click()],
    ['studies', () => page.getByTestId('perps-chart-studies').first().click()],
    ['alerts', () => page.getByTestId('perps-alerts-bell').click()],
    ['alert-form', () => page.getByTestId('perps-chart').first().getByRole('button', { name: 'Set an alert at the last price' }).click()],
    [
      'settings',
      async () => {
        await page.getByTestId('perps-settings-key').click();
        await page.getByTestId('perps-menu-settings').click();
        await page.getByTestId('perps-settings-display').waitFor();
      },
    ],
    [
      'shortcuts',
      async () => {
        await page.getByTestId('perps-settings-key').click();
        await page.getByTestId('perps-menu-shortcuts').click();
        await page.getByTestId('perps-shortcuts').waitFor();
      },
    ],
    [
      'icons',
      async () => {
        await page.getByTestId('perps-layouts').getByRole('button', { name: 'Summit', exact: true }).click({ button: 'right' });
      },
    ],
  ];
  page.setDefaultTimeout(8_000);
  for (const [name, go] of steps) {
    await go().catch((why) => console.log(name, String(why).slice(0, 200)));
    await page.waitForTimeout(500);
    await shot(page, `l33-pop-${name}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
});

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`look ${width} results`, async ({ page }) => {
    test.setTimeout(180_000);
    await openLinkedDesk(page, width, height, () => routeChartMarkets(page));
    page.setDefaultTimeout(8_000);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'P&L', exact: true }).click();
    await settled(page);
    for (const name of ['By market', 'Calendar']) {
      await page
        .locator('[data-type="pnl"]')
        .first()
        .getByRole('tab', { name })
        .or(page.locator('[data-type="pnl"]').first().getByRole('button', { name }))
        .first()
        .click()
        .catch((why) => console.log(name, String(why).slice(0, 200)));
      await page.waitForTimeout(600);
      await shot(page, `l33-pnl-${name.toLowerCase().replace(/\W+/g, '-')}-${width}`);
    }
    await page
      .locator('[data-testid="perps-pnl-how"] summary')
      .first()
      .click()
      .catch(() => undefined);
    await page.waitForTimeout(300);
    await shot(page, `l33-pnl-how-${width}`);
  });
