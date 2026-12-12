import { expect } from '@playwright/test';

/**
 * Money's "Where your money sits" sheet: every panel the drawn Money page leaves off (the total worked out, each
 * place's table, what is moving, the tiles) sits one tap away. A person presses the drawn wallet / trading / spending bar
 * under the total; this does the same, once, and gives the sheet back.
 */
export async function openWhere(page) {
  const sheet = page.getByTestId('assets-where');
  if (await sheet.isVisible()) return sheet;
  await page.getByTestId('assets-where-open').click({ timeout: 30_000 });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Closes the sheet with its own Close key, back to the drawn page. */
export async function closeWhere(page) {
  const sheet = page.getByTestId('assets-where');
  if (!(await sheet.isVisible())) return;
  await page.getByTestId('assets-where-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toBeHidden();
}
