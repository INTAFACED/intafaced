import { expect } from './journey.mjs';
import { api } from './stack.mjs';
import { continueInWallet } from './venue.mjs';

// The futures desk's ticket and exit orders, as the person uses them on the stack's TEST venue: shared by the files that
// place orders and arm exits there (chart-settings-trading.pw.mjs; J-charts-desk-25.pw.mjs keeps its own copies until it
// is rewritten for another reason).

/** Picks the ticket's order type: Limit and Market from its strip, the others from the list beside it. */
export async function chooseOrderType(page, ticket, name) {
  if (name === 'Limit' || name === 'Market')
    return ticket.getByTestId('venue-order-types').getByRole('button', { name, exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** Approves the builder fee in the review where the venue still asks for it; once signed, it is not asked again. */
export async function builderFeeIfAsked(page, sheet) {
  const approval = sheet.locator('[data-line="builder-approval"]');
  await expect(approval.or(sheet.getByRole('button', { name: /^(Open|Add to) (long|short)$/ })).first()).toBeVisible();
  if ((await approval.count()) === 0 || /Signed, up to/.test(await approval.innerText())) return;
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(approval).toHaveText(/Signed, up to/, { timeout: 15_000 });
}

/** The position's exit orders dialog, from its row on the Positions table. */
export async function exitOrdersOf(page, row, symbol) {
  await row.getByRole('button', { name: `Exit orders ${symbol}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Exit orders for ${symbol}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Our record of the person's protections on `symbol`: the venue's trigger orders our door sent and our engine's stops. */
export async function protectionsOn(account, owner, symbol) {
  const { status, body } = await (await api(account)).get(`/api/v1/venue/protections?owner=${owner}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return body.protections.filter((p) => p.symbol === symbol);
}
