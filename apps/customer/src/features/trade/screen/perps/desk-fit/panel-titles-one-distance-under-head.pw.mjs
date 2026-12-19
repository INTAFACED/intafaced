import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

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
  test(`desk at ${width}x${height}: every Trade panel's title is in the desk's one title type, the positions' tabs on one line, and the secondary keys have no edge`, async ({
    page,
  }) => {
    await openOwnDesk(page, width, height);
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
          type: `${cs.fontSize}/${cs.fontWeight}`,
          inPanel: title.getBoundingClientRect().top >= head.getBoundingClientRect().top - 0.5,
        };
      }
      const blotter = document.querySelector('[data-panel="positions"] .pd-blotter');
      const tabs = blotter?.querySelector(':scope > .lit-segmented');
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
    const { label, key } = await deskRoles(page);
    for (const id of ['account', 'markets', 'orders'])
      expect(seen[id], `${id}: ${why}`).toEqual({ type: `${label}/${key}`, inPanel: true });
    expect(seen.tabsOneLine, why).toBe(true);
    for (const one of ['deposit', 'close']) expect(seen[one].edge, `${one}: ${why}`).toBe('0px none');
  });
