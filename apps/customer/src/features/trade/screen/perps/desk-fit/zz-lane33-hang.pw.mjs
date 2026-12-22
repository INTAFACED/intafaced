import { boxOf, openDesk, publishLiveFigures, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const middle = async (l) => { const b = await boxOf(l); return b.top + b.height / 2; };
test('settings numbers', async ({ page }) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page));
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  for (const id of ['chart-display', 'chart-price', 'chart-data', 'chart-trading']) {
    await page.getByTestId('perps-settings-tab-' + id).click();
    const part = page.getByTestId('perps-settings-' + id);
    await expect(part).toBeVisible();
    console.log(id + '\n' + (await part.evaluate((root) => {
      let last = null;
      const out = [];
      for (const el of root.querySelectorAll('legend, .lo-section-title, label, [role=switch], .lo-color-row, .lo-order-title')) {
        const r = el.getBoundingClientRect();
        if (r.height < 4) continue;
        const mid = r.top + r.height / 2;
        const id = el.dataset.testid ?? el.querySelector('[data-testid]')?.dataset.testid ?? '';
        const label = el.querySelector('.lo-row-label') ?? el;
        out.push([el.tagName, el.className, id, (el.textContent ?? '').slice(0, 40), 'h' + r.height.toFixed(1), 'left' + r.left.toFixed(0), 'gap ' + (last === null ? '' : (mid - last).toFixed(1)), getComputedStyle(label).fontWeight].join(' | '));
        last = mid;
      }
      return out.join('\n');
    })));
  }
});
for (const [width, height] of [[1280, 800], [1440, 900], [1710, 985]])
  test('watchlist numbers ' + width, async ({ page }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    const row = page.getByTestId('perps-watchlist').or(page.getByTestId('perps-markets')).locator('tbody tr[data-selected]').first();
    await row.hover();
    console.log(width + '\n' + (await row.evaluate((tr) => {
      const table = tr.closest('table');
      const say = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return [e.tagName, e.className, (e.textContent ?? '').slice(0, 14), r.left.toFixed(1), r.right.toFixed(1), 'pad ' + c.paddingLeft + ' ' + c.paddingRight, 'min ' + c.minWidth, 'w ' + c.width].join(' '); };
      const scroll = table.parentElement;
      return [say(scroll) + ' sw' + scroll.scrollWidth + ' cw' + scroll.clientWidth, say(table), ...[...table.querySelectorAll('thead th')].map(say), ...[...tr.children].map(say), ...[...tr.querySelectorAll('.pdm-row-keys, .pdm-row-keys button')].map(say)].join('\n');
    })));
  });
