import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { test } from '@playwright/test';

useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;

for (const [w, h] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
]) {
  test(`lane10 blotter ${w}`, async ({ page }) => {
    test.setTimeout(150_000);
    await openDesk(page, w, h, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page, { rounds: 90 });
    });
    const blotter = page.getByTestId('venue-blotter');
    await blotter.locator('tr[data-symbol="ETH-PERP"]').waitFor({ timeout: 30_000 });
    const shoot = async (name) => {
      await page.waitForTimeout(500);
      if (dir) await page.screenshot({ path: `${dir}/l10-${name}-${w}.png` });
    };
    await shoot('desk');
    for (const tab of ['Open orders', 'History', 'Funding']) {
      await blotter.getByRole('button', { name: tab, exact: true }).click();
      await shoot(tab.toLowerCase().replace(' ', '-'));
      if (tab !== 'History') continue;
      await blotter.getByRole('button', { name: 'Orders', exact: true }).click();
      await shoot('past-orders');
    }
  });
}
for (const [w, h] of [
  [1440, 900],
  [2560, 1440],
]) {
  test(`lane10 pnl ${w}`, async ({ page }) => {
    test.setTimeout(150_000);
    await openDesk(page, w, h, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page, { rounds: 90 });
    });
    await page.getByRole('button', { name: 'Add panel', exact: true }).first().click();
    await page.waitForTimeout(500);
    if (dir) await page.screenshot({ path: `${dir}/l10-add-${w}.png` });
    await page.getByRole('button', { name: /^(Add )?(P&L|Value and P&L)/ }).first().click();
    await page.keyboard.press('Escape');
    for (const view of ['Calendar', 'Markets']) {
      await page.getByRole('button', { name: view, exact: true }).first().click();
      await page.waitForTimeout(900);
      if (dir) await page.screenshot({ path: `${dir}/l10-pnl-${view.toLowerCase()}-${w}.png` });
    }
  });
}
