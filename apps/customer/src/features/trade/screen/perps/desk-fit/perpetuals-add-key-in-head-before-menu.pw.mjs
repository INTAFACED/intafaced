import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the Perpetuals list's + sits in its head, before ⋮, and adds to the list`, async ({ page }) => {
    await openOwnDesk(page, width, height);
    const { control } = await deskRoles(page);
    const panel = page.locator('section.pd-panel[data-type="watchlist"]').first();
    await expect(panel.getByRole('grid', { name: 'Markets' })).toBeVisible();
    const head = panel.locator(':scope > .pd-panel-head');
    const add = head.getByTestId('perps-watchlist-add');
    await expect(add).toHaveCount(1);
    await expect(panel.locator('.pd-panel-body [data-testid="perps-watchlist-add"]')).toHaveCount(0);
    const drawn = await head.evaluate((h) => {
      const key = h.querySelector('[data-testid="perps-watchlist-add"]');
      const menu = h.querySelector('.chrome-actions > .chrome-btn:last-child');
      const lines = [...key.querySelectorAll('svg path')].map((p) => p.getBoundingClientRect());
      const k = key.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      const keys = [...h.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
      return {
        beforeMenu: keys[keys.indexOf(key) + 1] === menu,
        gap: Math.round(m.left + m.width / 2 - (k.left + k.width / 2)),
        level: Math.abs(m.top + m.height / 2 - (k.top + k.height / 2)) <= 1,
        mark: Math.round(Math.max(...lines.map((r) => r.right)) - Math.min(...lines.map((r) => r.left))),
        grey: getComputedStyle(key).color === getComputedStyle(menu).color,
      };
    });
    expect(drawn).toEqual({ beforeMenu: true, gap: control, level: true, mark: 12, grey: true });

    await add.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pdm-search')).toHaveCount(0);

    const foot = panel.locator('.pd-panel-body').getByTestId('perps-watchlist-add-foot');
    await expect(foot).toHaveCount(1);
    expect(
      await foot.evaluate((e) => ({
        height: Math.round(e.getBoundingClientRect().height),
        corners: getComputedStyle(e).borderTopLeftRadius,
        words: e.innerText.trim(),
      })),
    ).toEqual({ height: control, corners: '0px', words: 'Add' });
    await foot.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
  });
