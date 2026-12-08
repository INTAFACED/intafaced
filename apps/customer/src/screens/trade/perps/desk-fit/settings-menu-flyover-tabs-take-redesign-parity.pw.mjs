import { boxOf, openDesk, routeDeskSettings, sized, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

/** Which parts of a control's look (as the desk-parity reading groups them) differ between two readings. */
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

/** What changes under the pointer, and while pressed (the pointer leaving before it lets go, so nothing is chosen). */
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

// Issue 14334: the desk-parity reading found nine controls in the settings menu, the settings flyover and the shortcuts'
// tabs that differ from the redesign; each takes the redesign's measures and reactions, in our colours.
test('desk settings: the menu, the flyover and the shortcuts tabs take the redesign measures and reactions (issue 14334)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985, () => routeDeskSettings(page));

  // The settings menu: rows 32 tall with 8 at each end; its on/off item draws a switch.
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
  // Assistive technology hears the item itself, as before.
  await expect(page.getByTestId('perps-menu-privacy')).toHaveAttribute('role', 'menuitemcheckbox');

  await row.click();
  const display = page.getByTestId('perps-settings-display');
  await expect(display).toBeVisible();

  // The page list: names 26 tall; one not chosen brightens its words under the pointer and while pressed, no layer.
  expect(Math.round((await boxOf(page.getByTestId('perps-settings-tab-display'))).height)).toBe(26);
  const orders = page.getByTestId('perps-settings-tab-orders');
  expect(Math.round((await boxOf(orders)).height)).toBe(26);
  expect(await reactions(page, orders)).toEqual({ over: ['edge', 'text'], held: ['edge', 'text'] });
  await expect(display).toBeVisible();

  // The Theme list: its layer under the pointer; pressed, its layer and its edge.
  const theme = display.locator('.lt-select-button');
  expect(await reactions(page, theme)).toEqual({ over: ['fill'], held: ['edge', 'fill'] });

  // Accessible colours: its words regular.
  const accessible = page.getByTestId('perps-settings-accessible').locator('.lo-row-label');
  expect(await sized(accessible, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '400' });

  // The sounds' tick boxes: 16, their edge alone reacting.
  const tick = page.getByTestId('perps-settings-sound-loading');
  const box = await boxOf(tick);
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([16, 16]);
  expect(await reactions(page, tick)).toEqual({ over: ['edge'], held: ['edge'] });

  // Reset: 30 tall, 13px at 600.
  const reset = page.getByTestId('perps-settings-display-reset');
  expect(Math.round((await boxOf(reset)).height)).toBe(30);
  expect(await sized(reset, 'font-size', 'font-weight')).toEqual({ 'font-size': '13px', 'font-weight': '600' });

  // The shortcuts' group tabs: 16 before their words, 4 after.
  await page.keyboard.press('Escape');
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const group = page.getByTestId('perps-shortcuts-tab-general');
  await expect(group).toBeVisible();
  expect(await sized(group, 'padding-left', 'padding-right')).toEqual({ 'padding-left': '16px', 'padding-right': '4px' });
});
