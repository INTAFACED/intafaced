// World: restart
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { openVenueDesk, venueForThisFile } from './venue.mjs';

// intafaced#13359, from the beta walk of 5 Dec 2026: Rename on a layout's menu opened with the focus on the dialog's
// Close key, so a trader who typed a name and pressed Enter closed it and kept the old name. Only the keyboard here:
// Rename opens on the name field with its text selected, and typing a name then Enter renames the layout.
const DESK = '/trade/perps?symbol=BTC-PERP';

venueForThisFile(test);

test('a layout is renamed from its menu with the keyboard alone', async ({ page }) => {
  test.setTimeout(180_000);
  const who = await signUp(page, 'lorn');
  await verify(page, who);
  await openVenueDesk(page, who, DESK, testWalletKey());

  const layouts = page.getByRole('navigation', { name: 'Layouts', exact: true });
  const shown = layouts.locator('[aria-current="true"]');
  await expect(shown).toBeVisible({ timeout: 30_000 });
  const before = (await shown.innerText()).trim();
  expect(before).not.toBe('');

  // Tab onto the shown layout's menu key: focus moves there by key, never by pointer.
  await shown.focus();
  await page.keyboard.press('Tab');
  await expect(layouts.getByRole('button', { name: `${before}: layout menu`, exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const rename = page.getByRole('menuitem', { name: 'Rename', exact: true });
  await expect(rename).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: `Rename ${before}`, exact: true });
  const field = dialog.getByRole('textbox', { name: 'Layout name', exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(before);
  expect(await field.evaluate((el) => [el.selectionStart, el.selectionEnd])).toEqual([0, before.length]);

  await page.keyboard.type('Scalp');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(layouts.locator('[aria-current="true"]')).toHaveText('Scalp');
});
