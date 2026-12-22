import { expect, test } from '@playwright/test';
import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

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
    for (const id of Object.keys(TITLES)) expect(seen[id], `${id}: ${why}`).toEqual({ offset: 8, type: '13px/540/20px' });
    expect(seen.tabsUnderTitle, why).toBe(true);
    expect(seen.tabsOneLine, why).toBe(true);
    for (const key of ['deposit', 'close']) expect(seen[key], `${key}: ${why}`).toEqual({ edge: '0px none', filled: true });
  });

// Catches: the coin and scanner panels keeping margins of their own beside the other widgets; no other test reads where their titles start.
test('desk at 1440x900: the coin and scanner panels start their titles where every other panel does', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-scanner').first().click();
  await expect(page.locator('[data-type="asset"] .scan-name')).toBeVisible();
  await expect(page.locator('[data-type="scanner"] .scan-title')).toBeVisible();
  const places = await page.evaluate(() =>
    Object.fromEntries(
      Object.entries({ asset: '.scan-name', scanner: '.scan-title' }).map(([type, selector]) => {
        const panel = document.querySelector(`[data-type="${type}"]`);
        const words = document.createRange();
        words.selectNodeContents(panel.querySelector(selector));
        const at = words.getBoundingClientRect();
        const head = panel.querySelector('.pd-panel-head').getBoundingClientRect();
        return [
          type,
          { in: Math.round(at.left - panel.getBoundingClientRect().left), middle: Math.round(at.top + at.height / 2 - head.bottom) },
        ];
      }),
    ),
  );
  expect(places).toEqual({ asset: { in: 12, middle: 18 }, scanner: { in: 12, middle: 18 } });
});
