import { expect, test } from '@playwright/test';
import { openDesk, routeDeskSettings, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { holdsStopAndTarget, readChartLibrary, savedDeskOf } from '../testing/many-charts.test-util.mjs';
import { venuePublishes } from '../testing/command-window.test-util.mjs';
import { settled, shot } from '../testing/link-desk.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
useDemoNode();
const world = (page) => async () => {
  await venuePublishes(page);
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const { status, json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const live = { 'BTC-PERP': ['58814.5', '0.0000125', '28412.53'], 'ETH-PERP': ['1659.5', '0.0000098', '612345.8'] };
    const value = json.value.map((m) => (live[m.symbol] ? { ...m, triggerSources: ['mark'], mark: { known: true, value: live[m.symbol][0] }, funding: { known: true, value: { rate: live[m.symbol][1], intervalSeconds: 3600, nextFundingAt: new Date(DEMO_NOW + 1_500_000).toISOString() } }, openInterest: { known: true, value: { size: live[m.symbol][2], capSize: null } } } : m));
    return route.fulfill({ status, json: { ...json, value } });
  });
  await holdsStopAndTarget(page, { stop: 0.985, target: 1.045 });
  await routeOwnerSignedReview(page);
};
const ready = async (page) => { await settled(page); await page.waitForTimeout(2500); await page.mouse.move(2, 2); await page.waitForTimeout(600); };
for (const [w, h] of [[2560, 1440], [1280, 1440], [1440, 900], [5120, 1440]]) {
  test('final desk ' + w, async ({ page }) => {
    test.setTimeout(240_000);
    page.setDefaultTimeout(12_000);
    await openDesk(page, w, h, world(page));
    await ready(page);
    await shot(page, 'final-summit-' + w + 'x' + h);
    const part = async (name, go) => { await go().catch((why) => console.log('FINAL', w, name, String(why).slice(0, 400))); };
    await part('review', async () => {
      const ticket = page.getByTestId('perps-ticket').first();
      await ticket.getByLabel(/^(Size|Quantity)/).first().fill('0.05');
      await page.waitForTimeout(900);
      await ticket.getByRole('button', { name: 'Review long' }).click();
      await page.waitForTimeout(1500);
      await shot(page, 'final-review-' + w + 'x' + h);
      await page.keyboard.press('Escape');
    });
    await part('window', async () => {
      await page.keyboard.press('Control+k');
      await expect(page.locator('.finder-dialog input[name=global-search]')).toBeFocused();
      await page.waitForTimeout(700);
      await shot(page, 'final-window-' + w + 'x' + h);
      await page.keyboard.press('Escape');
    });
    for (const name of ['P&L', 'Options', 'Two charts', 'Scanner', 'Chart focus'])
      await part(name, async () => {
        const row = page.getByRole('navigation', { name: 'Layouts' });
        const direct = row.getByRole('button', { name, exact: true });
        if (await direct.isVisible()) await direct.click();
        else { await row.getByRole('button').first().click(); await page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true })).first().click(); }
        await ready(page);
        await shot(page, 'final-' + name.toLowerCase().replace(/\W+/g, '-') + '-' + w + 'x' + h);
      });
  });
}
test('final sixteen', async ({ page }) => {
  test.setTimeout(240_000);
  await readChartLibrary(page);
  await openDesk(page, 2560, 1440, async () => { await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(16)); await world(page)(); });
  await expect(page.getByTestId('venue-chart')).toHaveCount(16);
  await ready(page);
  await page.waitForTimeout(3000);
  await shot(page, 'final-sixteen-charts-2560x1440');
});
