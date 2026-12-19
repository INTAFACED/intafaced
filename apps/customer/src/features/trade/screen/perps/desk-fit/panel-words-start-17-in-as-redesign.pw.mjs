import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const insets = (page) =>
  page.evaluate(() => {
    const start = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().left - el.closest('.pd-panel').getBoundingClientRect().left;
    };
    const titles = Object.fromEntries(
      [...document.querySelectorAll('.pd-panel [data-panel-title]')].map((t) => [t.closest('.pd-panel').dataset.type, start(t)]),
    );
    const balance = document.querySelector('.pd-panel[data-type="account"] .account-balance');
    return { titles, balance: balance && start(balance) };
  });

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  // Catches: one panel's title or figures starting nearer its edge than the next panel's, so the desk's words don't line up
  test(`desk at ${width}x${height}: every panel's words start one inset in from its edge, the design system's`, async ({ page }) => {
    await openOwnDesk(page, width, height);
    await expect(page.getByTestId('perps-recent-orders')).toBeVisible();
    await expect(page.locator('.pd-panel[data-type="account"] .account-balance')).toBeVisible();
    const { pad } = await deskRoles(page);
    const m = await insets(page);
    for (const type of ['account', 'watchlist', 'orders', 'order-entry']) {
      expect(Math.abs(m.titles[type] - pad), `${type}'s title ${pad} in: ${JSON.stringify(m)}`).toBeLessThanOrEqual(1.5);
    }
    expect(Math.abs(m.balance - pad), `the account's figure ${pad} in, under its title: ${JSON.stringify(m)}`).toBeLessThanOrEqual(1.5);
  });
}
