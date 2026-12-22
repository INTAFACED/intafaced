import { expect, test } from '@playwright/test';
import { boxOf, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
])
  test(`desk at ${width}x${height}: the Perpetuals list's + sits in its head, before ⋮, and adds to the list`, async ({ page }) => {
    await openDesk(page, width, height);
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
    expect(drawn).toEqual({ beforeMenu: true, gap: 26, level: true, mark: 12, grey: true });

    await add.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pdm-search')).toHaveCount(0);

    const foot = panel.locator('.pd-panel-body').getByTestId('perps-watchlist-add-foot');
    const name = head.getByTestId('perps-watchlist-switch');
    await expect(name, 'the list is named in its head, once').toHaveCount(1);
    const [word, key] = [await boxOf(name.locator('[data-panel-title]')), await boxOf(add)];
    expect(word.top + word.height / 2, 'on the line of the keys beside it').toBeCloseTo(key.top + key.height / 2, 0);
    const type = (el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight, el.scrollWidth <= el.clientWidth];
    expect(await name.locator('[data-panel-title]').evaluate(type), 'whole, in the type of every panel name').toEqual([
      '13px',
      '550',
      true,
    ]);

    const rows = await panel.locator('.pdm-table tbody tr[data-symbol]').count();
    if ((await boxOf(panel)).height < 256 && rows > 4)
      return expect(foot, 'a short panel with many markets gives its height to them: one +').toHaveCount(0);
    await expect(foot).toHaveCount(1);
    expect(
      await foot.evaluate((e) => ({
        height: Math.round(e.getBoundingClientRect().height),
        corners: getComputedStyle(e).borderTopLeftRadius,
        words: e.innerText.trim(),
      })),
    ).toEqual({ height: 28, corners: '0px', words: 'Add' });
    await foot.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
  });
