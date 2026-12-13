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

/** The sheet the address names, read as the page reads it: a page loaded or reloaded on that address opens it itself. */
function namedSheet(page) {
  const params = new URL(page.url()).searchParams;
  const named = Object.keys(SHEETS).find((name) => name === params.get('sheet'));
  if (named) return { name: named, asset: params.get('asset') };
  if (params.has('asset')) return { name: 'lots', asset: params.get('asset') };
  return params.has('view') || params.has('by') ? { name: 'detail', asset: null } : null;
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
  // A sheet the address names opens as the page draws: wait for it, or a press on the page lands as the page goes inert.
  const named = namedSheet(page);
  if (named !== null) await expect(dialogOf(page, named.name)).toBeVisible({ timeout: 30_000 });
  if (await dialog.isVisible()) {
    if (name !== 'lots' || named === null || named.asset === null || named.asset === asset) return dialog;
  }
  await closePnlSheet(page);
  const main = page.locator('main').first();
  const control = name === 'lots' ? main.locator(`tr[data-asset="${asset}"] th a`).first() : main.locator(`[data-opens="${name}"]`);
  await control.click({ timeout: 30_000 });
  await expect(dialog).toBeVisible();
  return dialog;
}
