// Issue 14361, the redesign's workspace picture S01, in a production build on the demo world (perps-fit.playwright.config.mjs):
// on Trade every panel's title sits the same distance under its head, 16 px, in the pane's type (21 px at 400): the
// account's, the markets list's, the recent orders' and the positions'. The positions' title is a plain title like the
// others, its lists' tabs under it on one line, every tab whole. The secondary keys are filled, with no edge: the account's Deposit and a position's
// Close key. Checked at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const TITLES = {
  account: '.account-head h2',
  markets: '[data-testid="perps-watchlist-switch"] > span',
  orders: '.pd-panel > h2.widget-title',
  positions: '.pd-blotter > h2',
};

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: every Trade panel's title sits 16 px under its head, in the pane's type, and the secondary keys are filled`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await expect(page.locator('[data-panel="positions"] [data-testid="venue-blotter"]')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Close \d+%$/ }).first()).toBeVisible();
    const seen = await page.evaluate((titles) => {
      const out = {};
      for (const [id, selector] of Object.entries(titles)) {
        const panel = document.querySelector(`[data-panel="${id}"]`);
        const head = panel?.querySelector('.pd-panel-head');
        const title = panel?.querySelector(selector);
        if (!head || !title) {
          out[id] = null;
          continue;
        }
        const cs = getComputedStyle(title);
        out[id] = {
          offset: Math.round(title.getBoundingClientRect().top - head.getBoundingClientRect().bottom),
          type: `${cs.fontSize}/${cs.fontWeight}/${cs.lineHeight}`,
        };
      }
      const blotter = document.querySelector('[data-panel="positions"] .pd-blotter');
      const title = blotter?.querySelector(':scope > h2');
      const tabs = blotter?.querySelector(':scope > .lit-segmented');
      out.tabsUnderTitle = !!title && !!tabs && tabs.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 0.5;
      out.tabsOneLine =
        !!tabs &&
        new Set([...tabs.children].map((tab) => Math.round(tab.getBoundingClientRect().top))).size === 1 &&
        tabs.scrollWidth <= tabs.clientWidth;
      const look = (el) => {
        const cs = getComputedStyle(el);
        const panel = getComputedStyle(el.closest('.pd-panel')).backgroundColor;
        return {
          edge: `${cs.borderTopWidth} ${cs.boxShadow}`,
          filled: cs.backgroundColor !== panel && cs.backgroundColor !== 'rgba(0, 0, 0, 0)',
        };
      };
      const close = [...document.querySelectorAll('[data-panel="positions"] button')].find((b) =>
        /^Close \d+%$/.test(b.textContent.trim()),
      );
      out.deposit = look(document.querySelector('.account-head .deposit'));
      out.close = close ? look(close) : null;
      return out;
    }, TITLES);
    const why = JSON.stringify(seen);
    for (const id of Object.keys(TITLES)) expect(seen[id], `${id}: ${why}`).toEqual({ offset: 16, type: '21px/400/27px' });
    expect(seen.tabsUnderTitle, why).toBe(true);
    expect(seen.tabsOneLine, why).toBe(true);
    for (const key of ['deposit', 'close']) expect(seen[key], `${key}: ${why}`).toEqual({ edge: '0px none', filled: true });
  });
