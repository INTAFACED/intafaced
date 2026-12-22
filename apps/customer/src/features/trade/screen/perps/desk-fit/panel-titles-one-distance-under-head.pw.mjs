import { expect, test } from '@playwright/test';
import { openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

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
  test(`desk at ${width}x${height}: every Trade panel's title sits 8 px under its head, in the pane's type, and the secondary keys are filled`, async ({
    page,
  }) => {
    await openTradeDesk(page, width, height);
    await expect.soft(page.locator('[data-panel="positions"] [data-testid="venue-blotter"]')).toBeVisible();
    await expect.soft(page.getByRole('button', { name: /^Close \d+%$/ }).first()).toBeVisible();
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
    for (const id of Object.keys(TITLES)) expect.soft(seen[id], `${id}: ${why}`).toEqual({ offset: 8, type: '13px/540/20px' });
    expect.soft(seen.tabsUnderTitle, why).toBe(true);
    expect.soft(seen.tabsOneLine, why).toBe(true);
    for (const key of ['deposit', 'close']) expect.soft(seen[key], `${key}: ${why}`).toEqual({ edge: '0px none', filled: true });
  });
