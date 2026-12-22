import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const picture = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/stop-cover-${name}.png` }) : null;

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
]) {
  // Catches: a trader who adds 0.01 with a stop to 0.25 with none reading the review, the answer, the row or the chart as if all 0.26 were stopped; each part draws a figure of its own, and only the whole walk shows them beside each other.
  test(`desk at ${width}x${height}: adding to a position says how much of it the stop covers, from the review to the chart`, async ({
    page,
  }) => {
    const { venue, ticket, size, stop, btc, review, confirm } = await openTradingDesk(page, width, height);
    await ticket.getByRole('button', { name: 'Market', exact: true }).click();
    await size.fill('0.01');
    await stop.fill('55000');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    await expect(review.locator('[data-line="after-fill"]')).toHaveText('Long 0.26 BTC');
    await expect(review.locator('[data-line="new-stop"]')).toHaveText('0.01 BTC at 55,000');
    await expect(review.locator('[data-line="without-stop"]')).toHaveText('0.25 BTC');
    for (const seen of [review.locator('[data-line="worst-price"]'), confirm]) await expect(seen).toBeInViewport({ ratio: 1 });
    await picture(page, `${width}-1-review`);

    await confirm.click();
    await signInWallet(page, venue, () => venue.orders.some((one) => one.trigger));
    const inReview = review.getByTestId('venue-stop-receipt');
    await expect(inReview).toHaveAttribute('data-cover', 'short');
    await expect(inReview.getByRole('status')).toContainText('0.01 BTC filled');
    await expect(inReview.getByRole('status')).toContainText('Stop covers 0.01 of 0.26 BTC');
    await expect(review.locator('[data-line="after-fill"]'), 'the review keeps what was confirmed').toHaveText('Long 0.26 BTC');
    await picture(page, `${width}-2-receipt-in-review`);

    await review.getByRole('button', { name: 'Back', exact: true }).click();
    const receipt = ticket.getByTestId('venue-stop-receipt');
    await expect(receipt.getByRole('status')).toContainText('Stop covers 0.01 of 0.26 BTC');
    await expect(btc.locator('[data-cell="stop"]')).toContainText('The stops cover 0.01 of 0.26.');
    await expect(btc.locator('.pd-stop-part')).toBeVisible();
    await expect(page.getByTestId('chart-account-lines').first()).toContainText('Stop 0.01 at 55,000');
    const handle = page.getByTestId('exit-line-stop').first();
    await expect(handle).toHaveAccessibleDescription('Stop covers 0.01 of 0.26 BTC');
    await handle.hover();
    await expect(
      page.getByText('Stop covers 0.01 of 0.26 BTC').filter({ visible: true }),
      'the receipt, and the tip on the handle',
    ).toHaveCount(2);
    await picture(page, `${width}-3-receipt-row-chart`);

    await receipt.getByRole('button', { name: 'Exit orders' }).click();
    await expect(page.locator('dialog:modal')).toContainText('Exit orders for BTC-PERP');
  });
}
