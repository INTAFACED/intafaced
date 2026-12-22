import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeDeskAlerts, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const at = new Date(DEMO_NOW).toISOString();
const alert = (n, targetPrice, condition) => ({
  id: `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`,
  userId: '00000000-0000-4000-8000-000000000001',
  marketId: 'BTC-PERP',
  market: { kind: 'venue', symbol: 'BTC-PERP' },
  kind: 'price', direction: condition === 'crossing_up' ? 'above' : 'below', condition, targetPrice, status: 'active', firedAt: null,
  createdAt: at, updatedAt: at, name: null, message: null, expiresAt: null, extras: [], frequency: 'once', source: 'mark', fireCount: 0,
  lastFiredAt: null, stopReason: null, channels: null, webhookUrl: null,
});
async function open(page, width, height, path) {
  page.setDefaultTimeout(12_000);
  await openLinkedDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page, { rounds: 40 });
    await routeOwnerSignedReview(page);
    const store = await routeDeskAlerts(page);
    store.items.push(alert(1, '59600', 'crossing_up'));
  }, path);
  await settled(page);
  await page.waitForTimeout(1200);
}
const attempt = async (name, go) => { await go().catch((why) => console.log('LOOK', name, String(why).slice(0, 300))); };

for (const [width, height] of [[1440, 900], [1710, 985], [2560, 1440], [5120, 1440]]) {
  test(`look ${width} layouts`, async ({ page }) => {
    test.setTimeout(300_000);
    await open(page, width, height);
    await shot(page, `l50-summit-${width}`);
    for (const name of ['Two charts', 'Options', 'Chart focus', 'Scanner', 'P&L']) {
      await attempt(name, async () => {
        await page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name, exact: true }).click();
        await settled(page);
        await page.mouse.move(2, 2);
        await page.waitForTimeout(1200);
        await shot(page, `l50-${name.toLowerCase().replace(/\W+/g, '-')}-${width}`);
      });
    }
  });
  test(`look ${width} open things`, async ({ page }) => {
    test.setTimeout(300_000);
    await open(page, width, height);
    await attempt('alert set', async () => {
      await page.getByTestId('perps-chart').first().getByRole('button', { name: 'Set an alert at the last price' }).click();
      await page.waitForTimeout(500);
      await shot(page, `l50-alert-form-${width}`);
      await page.keyboard.press('Escape');
    });
    const blotter = page.getByTestId('perps-blotter');
    for (const [tab, as] of [['Open orders', 'orders'], ['History', 'history'], ['Recent orders', 'recent'], ['Fills', 'fills']])
      await attempt(tab, async () => {
        const key = blotter.getByRole('button', { name: tab, exact: true }).or(blotter.getByRole('tab', { name: tab, exact: true })).first();
        if (!(await key.count())) return console.log('LOOK no tab', tab);
        await key.click();
        await page.waitForTimeout(500);
        await blotter.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l50-blotter-${as}-${width}.png` });
      });
    await attempt('recent hover', async () => {
      const panel = page.getByTestId('perps-recent-orders').first();
      if (!(await panel.isVisible())) return console.log('LOOK no recent panel');
      await panel.locator('tbody tr').first().hover();
      await page.waitForTimeout(300);
      await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l50-recent-hover-${width}.png` });
    });
    await attempt('order review', async () => {
      const ticket = page.getByTestId('perps-ticket').first();
      await ticket.getByLabel(/^(Size|Quantity)/).first().fill('0.05');
      await page.waitForTimeout(700);
      await shot(page, `l50-ticket-filled-${width}`);
      await ticket.getByRole('button', { name: 'Review long' }).click();
      await page.waitForTimeout(1500);
      await shot(page, `l50-review-${width}`);
      await page.keyboard.press('Escape');
    });
    await attempt('window', async () => {
      await page.keyboard.press('Control+k');
      await expect(page.locator('.finder-dialog input[name=global-search]')).toBeFocused();
      await page.waitForTimeout(700);
      await shot(page, `l50-window-${width}`);
      await page.keyboard.type('btc');
      await page.waitForTimeout(700);
      await shot(page, `l50-window-btc-${width}`);
      await page.keyboard.press('Escape');
    });
    await attempt('gallery', async () => {
      await page.getByTestId('perps-panel-add').click();
      await page.waitForTimeout(500);
      await shot(page, `l50-gallery-${width}`);
      await page.keyboard.press('Escape');
    });
  });
}
for (const [name, width, height] of [['phone', 390, 844], ['phone-wide', 844, 390]])
  test(`look ${name}`, async ({ page }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(8_000);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page, { rounds: 40 });
      await routeOwnerSignedReview(page);
    });
    await settled(page);
    await page.waitForTimeout(5000);
    const snap = (as) => page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/l50-${name}-${as}.png`, fullPage: true });
    await snap('first');
    for (const one of ['Order', 'Positions', 'Markets'])
      await attempt(`part ${one}`, async () => {
        await page.getByRole('button', { name: one, exact: true }).or(page.getByRole('link', { name: one, exact: true })).first().click();
        await page.waitForTimeout(5000);
        await snap(`part-${one.toLowerCase()}`);
      });
    const names = await page.getByRole('tab').allInnerTexts();
    console.log('LOOK tabs', name, JSON.stringify(names));
    for (const one of [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 10))
      await attempt(`tab ${one}`, async () => {
        await page.getByRole('tab', { name: one, exact: true }).first().click();
        await page.waitForTimeout(5000);
        await snap(one.toLowerCase().replace(/\W+/g, '-'));
      });
  });
