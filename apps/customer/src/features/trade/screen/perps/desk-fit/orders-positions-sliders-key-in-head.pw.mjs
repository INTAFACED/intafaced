import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: Recent orders and Positions carry their table's sliders key in the head, before ⋮`, async ({
    page,
  }) => {
    await openOwnDesk(page, width, height);
    const { control, head } = await deskRoles(page);
    for (const type of ['orders', 'positions']) {
      const panel = page.locator(`section.pd-panel[data-type="${type}"]`).first();
      await expect(panel.locator('table[data-view]').first()).toBeVisible();
      const bar = panel.locator(':scope > .pd-panel-head');
      const key = bar.getByRole('button', { name: 'Customise view' });
      await expect(key).toHaveCount(1);
      const drawn = await bar.evaluate((h) => {
        const key = h.querySelector('.lt-table-key');
        const menu = h.querySelector('.chrome-actions > .chrome-btn:last-child');
        const mark = key.querySelector('svg').getBoundingClientRect();
        const k = key.getBoundingClientRect();
        const m = menu.getBoundingClientRect();
        const keys = [...h.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        return {
          beforeMenu: keys[keys.indexOf(key) + 1] === menu,
          gap: Math.round(m.left + m.width / 2 - (k.left + k.width / 2)),
          level: Math.abs(m.top + m.height / 2 - (k.top + k.height / 2)) <= 1,
          mark: Math.round(mark.width),
          grey: getComputedStyle(key).color === getComputedStyle(menu).color,
        };
      });
      expect({ type, ...drawn }).toEqual({ type, beforeMenu: true, gap: control, level: true, mark: 14, grey: true });
      await expect(panel.locator('.pd-panel-body .lt-table-key')).toHaveCount(0);
    }

    // Catches: Recent orders' heading row drifting down from its title, or its count laid over the headings
    const orders = page.locator('section.pd-panel[data-type="orders"]').first();
    const gap = await orders.evaluate((p) => {
      const title = p.querySelector(':scope > .widget-title');
      const words = document.createRange();
      words.selectNodeContents(title.firstChild);
      const w = words.getBoundingClientRect();
      const head = p.querySelector('table[data-view] > thead').getBoundingClientRect();
      const mark = title.querySelector('.lit-tag')?.getBoundingClientRect();
      return {
        gap: Math.round((head.top + head.height / 2 - (w.top + w.height / 2)) * 2) / 2,
        markClear: !mark || mark.bottom <= head.top,
      };
    });
    expect(gap.markClear).toBe(true);
    expect(gap.gap).toBeLessThanOrEqual(head + 2);

    const positions = page.locator('section.pd-panel[data-type="positions"]').first();
    const heads = () => positions.locator('table[data-view] > thead > tr > th').evaluateAll((ths) => ths.map((th) => th.dataset.colKey));
    expect(await heads()).toContain('mark');
    await positions.locator(':scope > .pd-panel-head').getByRole('button', { name: 'Customise view' }).click();
    const arrange = page.getByRole('dialog', { name: 'Arrange Positions' });
    await expect(arrange).toBeVisible();
    await arrange.locator('li[data-column="mark"]').getByRole('checkbox').click();
    await expect.poll(heads).not.toContain('mark');
    await arrange.locator('li[data-column="mark"]').getByRole('checkbox').click();
    await expect.poll(heads).toContain('mark');
    await page.keyboard.press('Escape');

    const watchlist = page.locator('section.pd-panel[data-type="watchlist"]').first();
    await expect(watchlist.locator('.pd-panel-body .lt-table-key')).toHaveCount(0);
    await expect(watchlist.locator(':scope > .pd-panel-head .lt-table-key')).toHaveCount(1);
  });
