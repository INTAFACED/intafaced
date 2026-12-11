// Issue 12921 (finding 4 of the picture review on 62bb771): the redesign's pictures start every panel's words 17 in from
// the panel tile's edge, in line with the head's link square (S01's Individual and Recent orders, S02's Positions, S03's
// Amazon). Ours started them 14 in (Positions 15): the panel body's 1rem, and the titles outside it their own 1rem.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** Where each docked panel's title, and the first words of the account and the ticket, start from the panel tile's edge. */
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
  test(`desk at ${width}x${height}: every panel's words start 17 in from its tile's edge, as the redesign's (#12921)`, async ({ page }) => {
    await openDesk(page, width, height);
    await expect(page.getByTestId('perps-recent-orders')).toBeVisible();
    await expect(page.locator('.pd-panel[data-type="account"] .account-balance')).toBeVisible();
    const m = await insets(page);

    for (const type of ['account', 'watchlist', 'orders', 'positions', 'order-entry']) {
      expect(m.titles[type], `${type}'s title 17 in: ${JSON.stringify(m)}`).toBeCloseTo(17, 0);
    }
    expect(m.balance, `the account's figure 17 in, under its title: ${JSON.stringify(m)}`).toBeCloseTo(17, 0);
  });
}
