import { across, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
const type = async (page, words) => {
  await page.keyboard.press('Control+k');
  const input = page.locator('.finder-dialog input[name=global-search]');
  await input.fill(words);
  await input.press('Enter');
};
const wholeStop = (order, size) => ({
  ...order,
  venueOrderId: '610001',
  venueClientOrderId: `0x${'61'.padStart(32, '0')}`,
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'stop_loss',
  price: '55000',
  amount: size,
  filled: '0',
  remaining: size,
  averagePrice: null,
  status: 'open',
  reduceOnly: true,
  trigger: { price: '55000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
});

// Catches: two typed steps that sign the stop before the close or drop the old stop first, and a kept market closed with the rest; only the whole desk joins the typed line, the reviews, the wallet and the venue.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: "btc half off, stop to entry" and "close everything except eth" each take one review`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { venue } = await openTradingDesk(page, width, height);
    const held = () => venue.positions.find((one) => one.symbol === 'BTC-PERP');
    const { size } = held();
    venue.orders = [wholeStop(venue.orders[0], size), ...venue.orders.filter((one) => one.symbol !== 'BTC-PERP' || !one.trigger)];

    await type(page, 'btc half off, stop to entry');
    const steps = page.getByTestId('venue-steps');
    await expect(steps.locator('li[data-step]')).toHaveCount(2, { timeout: 20_000 });
    await expect(steps.locator('[data-line="current-stop"]')).toContainText('55,000');
    await expect(steps).toContainText('Your current stop stays until the new one is active.');
    await shot(page, `steps-review-${width}`);
    const sheet = await steps.boundingBox();
    for (const line of await steps.locator('[data-line]').all()) expect(across(await line.boundingBox(), sheet)).toBe(true);
    expect(venue.sent).toEqual([]);
    await steps.getByRole('button', { name: 'Confirm both steps', exact: true }).click();
    const stands = steps.getByTestId('steps-stand');
    await signInWallet(page, venue, () => stands.isVisible());
    expect(venue.sent.map((one) => one.kind)).toEqual(['place_order', 'stop', 'cancel_orders']);
    expect(venue.sent[0]).toMatchObject({ side: 'sell', reduceOnly: true });
    expect(venue.sent[1].quantity).toBe(held().size);
    await expect(stands).toContainText('covers all of it');
    await shot(page, `steps-done-${width}`);
    await steps.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(steps).toHaveCount(0);

    const before = venue.sent.length;
    await type(page, 'close everything except gold');
    const said = page.getByTestId('close-all-problem');
    await expect(said).toContainText('gold', { timeout: 20_000 });
    await shot(page, `close-all-unknown-name-${width}`);
    await page.getByTestId('venue-close-all').getByRole('button', { name: 'Back', exact: true }).click();
    await type(page, 'close everything except eth');
    const review = page.getByTestId('venue-flatten-review');
    await expect(review.getByTestId('close-all-kept')).toContainText('ETH-PERP stays open', { timeout: 20_000 });
    await shot(page, `close-all-review-${width}`);
    await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
    const verdict = page.getByTestId('venue-close-all').getByTestId('venue-flatten-verdict');
    await signInWallet(page, venue, async () => (await verdict.count()) > 0 && (await verdict.getAttribute('data-verdict')) !== 'running');
    await expect(verdict).toHaveAttribute('data-verdict', 'clear');
    await shot(page, `close-all-done-${width}`);
    expect(venue.positions.map((one) => one.symbol)).toEqual(['ETH-PERP']);
    const touched = venue.sent.slice(before).flatMap((one) => one.symbol ?? one.orders.map(({ symbol }) => symbol));
    expect(touched).not.toContain('ETH-PERP');
  });
