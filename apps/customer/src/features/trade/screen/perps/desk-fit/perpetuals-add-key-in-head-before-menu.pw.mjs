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
    expect(drawn).toEqual({ beforeMenu: true, gap: 28, level: true, mark: 12, grey: true });

    await add.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pdm-search')).toHaveCount(0);

    const foot = panel.locator('.pd-panel-body').getByTestId('perps-watchlist-add-foot');
    const name = head.getByTestId('perps-watchlist-switch');
    const box = await boxOf(panel);
    if (box.height < 256) {
      await expect(foot, 'a short panel gives its height to markets: one +').toHaveCount(0);
      if (box.width < 232) return expect(name).toHaveCount(0);
      const [word, key] = [await boxOf(name.locator('[data-panel-title]')), await boxOf(add)];
      expect(word.top + word.height / 2, 'on the line of the keys beside it').toBeCloseTo(key.top + key.height / 2, 0);
      const type = (el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight, el.scrollWidth <= el.clientWidth];
      const ladder = await page.getByTestId('perps-depth').locator('.sm-heading').evaluate(type);
      expect(await name.locator('[data-panel-title]').evaluate(type), "whole, in the type of the Ladder's name").toEqual([
        ...ladder.slice(0, 2),
        true,
      ]);
      return;
    }
    await expect(name).toHaveCount(0);
    await expect(foot).toHaveCount(1);
    expect(
      await foot.evaluate((e) => ({
        height: Math.round(e.getBoundingClientRect().height),
        corners: getComputedStyle(e).borderTopLeftRadius,
        words: e.innerText.trim(),
      })),
    ).toEqual({ height: 40, corners: '0px', words: 'Add' });
    await foot.click();
    await expect(page.locator('.pdm-search')).toBeVisible();
  });
