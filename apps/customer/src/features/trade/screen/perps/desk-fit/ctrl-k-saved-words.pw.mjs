import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row } from '../testing/command-window.test-util.mjs';

useDemoNode();

const LINE = 'long btc risk $200 stop 2% target 2r';
const form = (page) => page.getByTestId('finder-word-form');
const said = (page) => page.getByTestId('finder-say');
const again = async (page) => {
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await expect(input).toBeFocused();
  return input;
};

// Catches: a saved word that sends, hides a market, or fills in another amount or market than the one typed; only the running desk joins the box, the kept settings and the review.
test('a line is saved under a word, used with another market and amount, renamed and removed', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page);
  await input.fill(LINE);
  await expect(page.getByTestId('finder-trade')).toBeVisible();
  await input.press('Control+s');
  const name = form(page).getByLabel('Name');
  await expect(name).toBeFocused();
  await expect(form(page).locator('u')).toHaveText(['btc', '$200']);
  await name.fill('eth');
  await expect(form(page).getByRole('alert')).toHaveText('Choose another name. “eth” is a market.');
  await name.press('Enter');
  await expect(form(page)).toBeVisible();
  await name.fill('scalp');
  await picture(page, 'word-form-1440');
  await name.press('Enter');
  await expect(said(page)).toHaveText('Saved. Type “scalp btc 200” to use it.');
  await expect(input).toHaveValue(LINE);

  await input.fill('scalp eth 100');
  await expect(said(page)).toContainText('This only shrinks the short you hold');
  await input.fill('scalp btc 100');
  await expect(page.getByTestId('finder-means')).toHaveText('“scalp” means long btc risk $100 stop 2% target 2r');
  await expect(row(page, /^Long [\d.]+ BTC$/)).toBeVisible();
  await picture(page, 'word-used-1440');
  await input.press('Enter');
  const review = page.getByTestId('venue-review');
  await expect(review).toBeVisible();
  await expect(page.locator('dialog:modal')).toContainText('no more than your 100 USDC');
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);

  await again(page);
  await input.fill('/words');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(LINE);
  await picture(page, 'words-1440');
  await input.press('Control+k');
  await page.locator('.finder-pane[open]').getByRole('option', { name: 'Rename' }).click();
  await expect(name).toHaveValue('scalp');
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);
  await expect(input).toBeFocused();
  await input.press('Control+k');
  await page.locator('.finder-pane[open]').getByRole('option', { name: 'Rename' }).click();
  await name.fill('swing');
  await name.press('Enter');
  await expect(rows.first()).toContainText('swing');
  await input.press('Control+k');
  await page.locator('.finder-pane[open]').getByRole('option', { name: 'Remove' }).click();
  await expect(said(page)).toHaveText('Remove “swing”?');
  await expect(row(page, 'Keep')).toHaveAttribute('aria-selected', 'true');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(said(page)).toContainText('No saved words.');
  expect(sent).toEqual([]);
});
