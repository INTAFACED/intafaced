import { expect, test } from '@playwright/test';
import { boxOf, openDesk, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const size = async (locator) => {
  const box = await boxOf(locator);
  return [Math.round(box.width), Math.round(box.height)];
};
const LOOK = ['background-color', 'background-image', 'color', 'border-top-color', 'box-shadow', 'outline-style'];

// Issue 13767: the top bar's layout tabs, its keys and the panel heads' keys take the redesign's own measures at its
// 1710x985 (px, our colours): the layout tabs' padding, the tab menu glyph 24 by 24 with corners 4, New layout 32 by 32
// with corners 4, Add panel padded 12 across with corners 4, every icon key in the top bar and the panel heads 32 by 32
// with corners 4; the account key changes only its fill under the pointer and while pressed; a panel head's market search
// is its own key.
test('desk at 1710x985: the top bar and panel-head keys take the redesign measures (#13767)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const bar = page.getByTestId('perps-bar');

  // The layout tabs: the shown one padded 12 at its start and none at its end; the others not padded.
  expect(await sized(bar.locator('.tab-pill--active .tab-main'), 'padding-left', 'padding-right')).toEqual({
    'padding-left': '12px',
    'padding-right': '0px',
  });
  const others = bar.locator('.tab-pill:not(.tab-pill--active) .tab-main');
  expect(await others.count()).toBeGreaterThan(0);
  for (const one of await others.all())
    expect(await sized(one, 'padding-left', 'padding-right')).toEqual({ 'padding-left': '0px', 'padding-right': '0px' });

  // A layout tab's menu glyph.
  const glyph = bar.locator('.tab-pill--active .tab-glyph');
  expect(await size(glyph)).toEqual([24, 24]);
  expect(await sized(glyph, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });

  // New layout.
  const plus = page.getByTestId('perps-layout-add');
  expect(await size(plus)).toEqual([32, 32]);
  expect(await sized(plus, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });

  // Add panel.
  const add = page.getByTestId('perps-panel-add');
  expect((await size(add))[1]).toBe(32);
  expect(await sized(add, 'padding-left', 'padding-right', 'border-top-left-radius')).toEqual({
    'padding-left': '12px',
    'padding-right': '12px',
    'border-top-left-radius': '4px',
  });

  // Every icon key in the top bar and in the panel heads.
  const keys = page.locator('.topbar-icon, .chrome-btn');
  expect(await bar.locator('.topbar-icon').count()).toBeGreaterThan(2);
  expect(await page.locator('.widget-chrome .chrome-btn').count()).toBeGreaterThan(2);
  for (const key of await keys.all()) {
    if (!(await key.isVisible())) continue;
    expect(await size(key)).toEqual([32, 32]);
    expect(await sized(key, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });
  }

  // A panel head's market search is its own key, not one of the head's icon keys.
  const search = page.getByTestId('perps-market-search-open');
  await expect(search).toBeVisible();
  await expect(search).not.toHaveClass(/chrome-btn/);

  // The account key: under the pointer and while pressed only its fill changes, never its edge or its icon.
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  const account = bar.getByRole('button', { name: 'Account menu' });
  const rest = await sized(account, ...LOOK);
  await account.hover();
  const hover = await sized(account, ...LOOK);
  await page.mouse.down();
  const held = await sized(account, ...LOOK);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  for (const seen of [hover, held]) {
    expect({ color: seen.color, edge: seen['border-top-color'], ring: seen['box-shadow'], outline: seen['outline-style'] }).toEqual({
      color: rest.color,
      edge: rest['border-top-color'],
      ring: rest['box-shadow'],
      outline: rest['outline-style'],
    });
    expect([seen['background-color'], seen['background-image']]).not.toEqual([rest['background-color'], rest['background-image']]);
  }
});
