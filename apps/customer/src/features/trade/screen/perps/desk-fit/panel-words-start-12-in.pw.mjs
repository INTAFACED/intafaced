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
      [...document.querySelectorAll('.pd-panel [data-panel-title]')]
        .filter((t) => t.getBoundingClientRect().width > 2)
        .map((t) => [t.closest('.pd-panel').dataset.type, start(t)]),
    );
    const tab = document.querySelector('.pd-panel[data-type="positions"] .pd-head-tabs :is([aria-selected="true"], [aria-pressed="true"])');
    const balance = document.querySelector('.pd-panel[data-type="account"] :is(.account-balance, .ac-balance)');
    return { titles, tab: tab && start(tab), balance: balance && start(balance) };
  });

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: every panel's name starts after its own link square and search, and the account's figures start under its name`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height);
    await expect(page.getByTestId('perps-recent-orders')).toBeVisible();
    await expect(page.locator('.pd-panel[data-type="account"] :is(.account-balance, .ac-balance)')).toBeVisible();
    const m = await insets(page);

    for (const [type, at] of Object.entries({ account: 10, watchlist: 34, orders: 56, 'order-entry': 56 }))
      expect(m.titles[type], `${type}'s name ${at} in: ${JSON.stringify(m)}`).toBeCloseTo(at, 0);
    const positions = m.titles.positions ?? m.tab;
    expect(positions, `the open tab names the positions panel, after its search: ${JSON.stringify(m)}`).toBeGreaterThanOrEqual(56);
    expect(positions, JSON.stringify(m)).toBeLessThanOrEqual(76);
    expect(Math.abs(m.balance - m.titles.account), `the account's figure under its name: ${JSON.stringify(m)}`).toBeLessThanOrEqual(2);
  });
}
