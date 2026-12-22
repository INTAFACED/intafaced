import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const drawn = (page) =>
  page.getByTestId('perps-account').evaluate((panel) => {
    const type = (el) => {
      const cs = getComputedStyle(el);
      return [cs.fontSize, cs.fontWeight, cs.color].join(' ');
    };
    const balance = panel.querySelector('.ac-balance');
    return {
      balance: balance ? type(balance) : null,
      rows: [...panel.querySelectorAll('.ac-row dt')].map((dt) => `${dt.textContent} ${type(dt)}`),
      heads: panel.querySelectorAll('.pd-panel-body :is(h2, h3)').length,
    };
  });

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  // Catches: one layout drawing the account in the older look, with its own rows, sizes or an Overview title; each layout alone passes its own checks, and types measure nothing.
  test(`desk at ${width}x${height}: the account is the same compact one in Summit and in another layout`, async ({ page }) => {
    await openDesk(page, width, height);
    const summit = await drawn(page);
    expect(summit.balance).not.toBeNull();
    expect(summit.heads).toBe(0);
    expect(summit.rows.length).toBeGreaterThanOrEqual(6);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    await expect.poll(() => drawn(page)).toEqual(summit);
  });
