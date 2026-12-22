import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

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
  test(`desk at ${width}x${height}: every panel's words start 12 in from its tile's edge`, async ({ page }) => {
    await openTradeDesk(page, width, height);
    await expect.soft(page.getByTestId('perps-recent-orders')).toBeVisible();
    await expect.soft(page.locator('.pd-panel[data-type="account"] .account-balance')).toBeVisible();
    const m = await insets(page);

    for (const type of ['account', 'watchlist', 'orders', 'positions', 'order-entry']) {
      expect.soft(m.titles[type], `${type}'s title 12 in: ${JSON.stringify(m)}`).toBeCloseTo(12, 0);
    }
    expect.soft(m.balance, `the account's figure 12 in, under its title: ${JSON.stringify(m)}`).toBeCloseTo(12, 0);
  });
}
