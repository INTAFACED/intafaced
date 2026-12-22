import { expect, test } from '@playwright/test';
import { boxOf, openDesk, showPart, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const size = async (locator) => {
  const box = await boxOf(locator);
  return [Math.round(box.width), Math.round(box.height)];
};
const LOOK = ['background-color', 'background-image', 'color', 'border-top-color', 'box-shadow', 'outline-style'];

test('desk at 1710x985: the top bar and panel-head keys take the redesign measures (#13767)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const bar = page.getByTestId('perps-bar');

  expect(await bar.locator('.tab-pill:not(.tab-pill--active) .tab-main').count()).toBeGreaterThan(0);
  for (const one of await bar.locator('.tab-main').all())
    expect(await sized(one, 'padding-left', 'padding-right')).toEqual({ 'padding-left': '12px', 'padding-right': '0px' });

  const glyph = bar.locator('.tab-pill--active .tab-glyph');
  expect(await size(glyph)).toEqual([24, 24]);
  expect(await sized(glyph, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });

  const plus = page.getByTestId('perps-layout-add');
  expect(await size(plus)).toEqual([32, 32]);
  expect(await sized(plus, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });

  const add = page.getByTestId('perps-panel-add');
  expect((await size(add))[1]).toBe(32);
  expect(await sized(add, 'padding-left', 'padding-right', 'border-top-left-radius')).toEqual({
    'padding-left': '12px',
    'padding-right': '12px',
    'border-top-left-radius': '4px',
  });

  const keys = page.locator('.topbar-icon, .chrome-btn');
  expect(await bar.locator('.topbar-icon').count()).toBeGreaterThan(2);
  expect(await page.locator('.widget-chrome .chrome-btn').count()).toBeGreaterThan(2);
  for (const key of await keys.all()) {
    if (!(await key.isVisible())) continue;
    expect(await size(key)).toEqual((await key.evaluate((el) => el.matches('.widget-chrome *'))) ? [24, 28] : [32, 32]);
    expect(await sized(key, 'border-top-left-radius')).toEqual({ 'border-top-left-radius': '4px' });
  }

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

test('desk at 390x844: the watchlist head’s + is as wide as a press, as the keys beside it (#13767)', async ({ page }) => {
  await openDesk(page, 390, 844);
  await showPart(page, 'Markets');
  const search = page.getByTestId('perps-watchlist-add');
  await expect(search).toBeVisible();
  const menu = page.getByTestId('perps-watchlist').locator('xpath=ancestor::section[1]').locator('.chrome-btn').last();
  expect(Math.round((await boxOf(search)).width)).toBe(44);
  expect(Math.round((await boxOf(menu)).width)).toBe(44);
});
