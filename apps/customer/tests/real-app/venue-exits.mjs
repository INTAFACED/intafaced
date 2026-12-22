import { expect } from './journey.mjs';

// Shared pieces of the venue futures desk's journeys (J-derivatives-34): how a figure is written, a position's exit orders, and the one review each of them opens.

/** A figure as the app writes it (displayAmount): thousands grouped, every decimal kept. */
export function displayedAmount(v) {
  const [whole, fraction] = v.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/** A venue position's exit-orders dialog on the futures desk, opened from its row on the Positions table. */
export async function openExitOrders(page, symbol) {
  await page
    .getByTestId('venue-positions')
    .locator(`tr[data-symbol="${symbol}"]`)
    .getByRole('button', { name: `Exit orders ${symbol}`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: `Exit orders for ${symbol}`, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The one review a press on the futures desk opens, confirmed. Until this press nothing is prepared, signed or sent. */
export async function confirmReview(page, testId, name) {
  const review = page.getByTestId(testId);
  await expect(review).toBeVisible({ timeout: 15_000 });
  await review.getByRole('button', { name, exact: true }).click();
}

export const confirmArm = (page) =>
  confirmReview(page, 'protect-arm-review', /^Confirm (exit order|take profit( limit)?|stop (loss|market|limit)|trailing stop)$/);
export const confirmMove = (page) => confirmReview(page, 'protect-move-review', 'Confirm move');
export const confirmDrop = (page) => confirmReview(page, 'protect-cancel-review', 'Confirm cancel');
export const confirmStopToEntry = (page) => confirmReview(page, 'breakeven-review', 'Confirm stop to entry');
