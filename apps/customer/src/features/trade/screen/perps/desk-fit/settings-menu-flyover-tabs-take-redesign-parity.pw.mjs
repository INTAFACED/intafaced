import { boxOf, deskRoles, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const PARTS = {
  fill: ['background-color', 'background-image'],
  text: ['color'],
  edge: ['border-top-color', 'border-top-width', 'box-shadow', 'outline-style'],
};
const look = (locator) =>
  locator.evaluate((el, parts) => {
    const s = getComputedStyle(el);
    return Object.fromEntries(Object.entries(parts).map(([part, props]) => [part, props.map((p) => s.getPropertyValue(p)).join('|')]));
  }, PARTS);
const changed = (a, b) =>
  Object.keys(a)
    .filter((part) => a[part] !== b[part])
    .sort();

async function reactions(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.mouse.move(1, 1);
  const rest = await look(control);
  await control.hover();
  const over = changed(rest, await look(control));
  await page.mouse.down();
  const held = changed(rest, await look(control));
  await page.mouse.move(1, 1);
  await page.mouse.up();
  return { over, held };
}

test('desk settings: the menu, the flyover and the shortcuts tabs take the redesign measures and reactions (issue 14334)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985, () => routeDeskSettings(page));
  const roles = await deskRoles(page);

  await page.getByTestId('perps-settings-key').click();
  const menu = page.locator('.lt-menu').filter({ has: page.getByTestId('perps-menu-settings') });
  await expect(menu).toBeVisible();
  const row = page.getByTestId('perps-menu-settings');
  expect(Math.round((await boxOf(row)).height)).toBe(32);
  expect(await sized(row, 'padding-left', 'padding-right')).toEqual({ 'padding-left': '8px', 'padding-right': '8px' });
  const toggle = menu.locator('[role="switch"]');
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(toggle).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByTestId('perps-menu-privacy')).toHaveAttribute('role', 'menuitemcheckbox');

  await row.click();
  const display = page.getByTestId('perps-settings-display');
  await expect(display).toBeVisible();

  expect(Math.round((await boxOf(page.getByTestId('perps-settings-tab-display'))).height)).toBe(24);
  const orders = page.getByTestId('perps-settings-tab-orders');
  expect(Math.round((await boxOf(orders)).height)).toBe(24);
  expect(await reactions(page, orders)).toEqual({ over: ['fill'], held: ['fill'] });
  await expect(display).toBeVisible();

  const theme = display.locator('.lt-select-button');
  expect(await reactions(page, theme)).toEqual({ over: ['fill'], held: ['fill'] });

  const accessible = page.getByTestId('perps-settings-accessible').locator('.lo-row-label');
  expect(await sized(accessible, 'font-size', 'font-weight')).toEqual({ 'font-size': roles.body, 'font-weight': '400' });

  const tick = page.getByTestId('perps-settings-sound-loading');
  const box = await boxOf(tick);
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([16, 16]);
  expect(await reactions(page, tick)).toEqual({ over: ['edge'], held: ['edge'] });

  const reset = page.getByTestId('perps-settings-display-reset');
  expect(Math.round((await boxOf(reset)).height)).toBe(32);
  expect(await sized(reset, 'font-size', 'font-weight')).toEqual({ 'font-size': roles.body, 'font-weight': roles.strong });

  await page.keyboard.press('Escape');
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const group = page.getByTestId('perps-shortcuts-tab-general');
  await expect(group).toBeVisible();
  expect(await sized(group, 'padding-left', 'padding-right')).toEqual({ 'padding-left': '16px', 'padding-right': '4px' });
});
