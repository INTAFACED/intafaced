// The redesign's workspace picture (S01, issue 12921), in a production build on the demo world
// (perps-fit.playwright.config.mjs): the Recent orders and Positions heads carry a sliders key before their ⋮. On the desk
// that key is the table's own Customise view, drawn in the panel's head: its 16px mark in the ⋮'s grey, its middle 28
// before the ⋮'s and level with it, as S01 measures (sliders 1647 to 1659, ⋮ at 1681). It arranges the table, and the
// table draws no second key of its own. The watchlist's key is in its head too, before its "+" (S01 draws nothing before Market). Checked on the Trade
// layout at 1710x985 and 1440x900. Recent orders' heading row sits as S01 draws it, its middle 43 under the title's words.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: Recent orders and Positions carry their table's sliders key in the head, before ⋮`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    for (const type of ['orders', 'positions']) {
      const panel = page.locator(`section.pd-panel[data-type="${type}"]`).first();
      await expect(panel.locator('table[data-view]').first()).toBeVisible();
      const head = panel.locator(':scope > .pd-panel-head');
      const key = head.getByRole('button', { name: 'Customise view' });
      await expect(key).toHaveCount(1);
      const drawn = await head.evaluate((h) => {
        const key = h.querySelector('.lt-table-key');
        const menu = h.querySelector('.chrome-actions > .chrome-btn:last-child');
        const mark = key.querySelector('svg').getBoundingClientRect();
        const k = key.getBoundingClientRect();
        const m = menu.getBoundingClientRect();
        // The next key the head draws after the sliders is the ⋮.
        const keys = [...h.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        return {
          beforeMenu: keys[keys.indexOf(key) + 1] === menu,
          gap: Math.round(m.left + m.width / 2 - (k.left + k.width / 2)),
          level: Math.abs(m.top + m.height / 2 - (k.top + k.height / 2)) <= 1,
          mark: Math.round(mark.width),
          grey: getComputedStyle(key).color === getComputedStyle(menu).color,
        };
      });
      expect({ type, ...drawn }).toEqual({ type, beforeMenu: true, gap: 28, level: true, mark: 16, grey: true });
      // The table keeps no key of its own.
      await expect(panel.locator('.pd-panel-body .lt-table-key')).toHaveCount(0);
    }

    // Catches: Recent orders' heading row drifting down from its title (S01: the heads' middle 42.5 under the title's
    // words' middle); no other check measures that gap, and the TEST mark must stay clear of it.
    const orders = page.locator('section.pd-panel[data-type="orders"]').first();
    const gap = await orders.evaluate((p) => {
      const title = p.querySelector(':scope > .widget-title');
      const words = document.createRange();
      words.selectNodeContents(title.firstChild);
      const w = words.getBoundingClientRect();
      const head = p.querySelector('table[data-view] > thead').getBoundingClientRect();
      const mark = title.querySelector('.lit-tag')?.getBoundingClientRect();
      return { gap: Math.round(head.top + head.height / 2 - (w.top + w.height / 2)), markClear: !mark || mark.bottom <= head.top };
    });
    expect(gap).toEqual({ gap: 43, markClear: true });

    // Pressed, it still arranges its table: Positions' Mark column hides and shows again.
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

    // The watchlist's key is in its head too, and its table draws none.
    const watchlist = page.locator('section.pd-panel[data-type="watchlist"]').first();
    await expect(watchlist.locator('.pd-panel-body .lt-table-key')).toHaveCount(0);
    await expect(watchlist.locator(':scope > .pd-panel-head .lt-table-key')).toHaveCount(1);
  });
