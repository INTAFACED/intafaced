import { across, openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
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

// Catches: two typed steps that sign the stop before the close or drop the old stop first; only the whole desk joins the typed line, the review, the wallet and the venue.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: "btc half off, stop to entry" takes one review and one confirm`, async ({ page }) => {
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
  });

// Catches: a kept market closed or its waiting orders cancelled with the rest; only the whole desk joins the typed line, the review and what is signed.
test('"close everything except eth" names ETH as kept in one review and signs nothing on it', async ({ page }) => {
  test.setTimeout(120_000);
  const world = { ...sessionWorld(), lost: 0, closeSlippageBps: 1_000 };
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
    await routeOwnerSignedReview(page);
    await routeSessionVenue(page, world);
  });
  await page
    .getByTestId('venue-session-offer')
    .getByRole('button', { name: 'Start trading session', exact: true })
    .click({ timeout: 30_000 });
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click({ timeout: 20_000 });
  await expect.poll(() => world.live, { timeout: 20_000 }).toBe(true);

  await type(page, 'close everything except eth');
  const review = page.getByTestId('venue-flatten-review');
  await expect(review.getByTestId('close-all-kept')).toContainText('ETH-PERP stays open', { timeout: 20_000 });
  await shot(page, 'close-all-review-1440');
  expect(world.intents).toEqual([]);
  await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
  const verdict = page.getByTestId('venue-close-all').getByTestId('venue-flatten-verdict');
  await expect(verdict).not.toHaveAttribute('data-verdict', 'running', { timeout: 60_000 });
  await shot(page, 'close-all-done-1440');
  const touched = new Set(world.intents.flatMap((one) => one.symbol ?? one.orders.map(({ symbol }) => symbol)));
  expect([...touched].sort()).toEqual(['BTC-PERP', 'XCRS-PERP', 'XRSK-PERP', 'XSTK-PERP']);
  expect(world.intents.filter((one) => one.kind === 'place_order' && !one.reduceOnly)).toEqual([]);
});
