import { expect } from './journey.mjs';

/** Each sheet of Profit and loss by the name in its control, with its own title. */
const SHEETS = {
  detail: 'Result details',
  method: 'How it is worked out',
  closed: 'Closed',
  value: 'Change in value',
  lots: 'Cost and lots',
};
const dialogOf = (page, name) => page.getByRole('dialog', { name: SHEETS[name], exact: true });

/** Profit and loss, once drawn. A link that opens a sheet leaves the page behind it, so the title is read by its tag. */
export async function pnlPage(page, query = '') {
  await page.goto(`/money/pnl${query}`);
  const main = page.locator('main').first();
  await expect(main.locator('h1').filter({ hasText: /^Profit and loss$/ })).toBeVisible();
  return main;
}

async function closePnlSheet(page) {
  const open = page.locator('main [role="dialog"]');
  if ((await open.count()) === 0) return;
  await open.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(open).toHaveCount(0);
}

/** Opens one sheet by its control on the page, as a person does: the lots by the coin's own row. */
export async function pnlSheet(page, name, asset) {
  const dialog = dialogOf(page, name);
  if (await dialog.isVisible()) return dialog;
  await closePnlSheet(page);
  const main = page.locator('main').first();
  const control = name === 'lots' ? main.locator(`tr[data-asset="${asset}"] th a`).first() : main.locator(`[data-opens="${name}"]`);
  await control.click({ timeout: 30_000 });
  await expect(dialog).toBeVisible();
  return dialog;
}
