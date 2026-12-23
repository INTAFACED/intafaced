import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const FEES = /\/api\/v1\/venue\/preview(\?|$)/;

/** Lets the answers of one address through, or keeps them back until it is opened again. */
async function gate(page, address) {
  let open = Promise.resolve();
  let release = () => {};
  await page.route(address, async (route) => {
    await open;
    return route.fallback();
  });
  return {
    shut: () => void (open = new Promise((resolve) => (release = resolve))),
    open: () => release(),
  };
}

// Catches: a hold that a real mouse cannot make or cannot take back, a row that moves away under it, and a worst price said below the panel's edge.
test('holding Close 50% with the mouse sends one order that can only reduce, and every way to back out sends nothing', async ({ page }) => {
  test.setTimeout(90_000);
  let world;
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
    await routeOwnerSignedReview(page);
    world = await routeSessionVenue(page, { ...sessionWorld(), lost: 0 }, { closeSlippageBps: 50 });
  });
  const fees = await gate(page, FEES);
  const prices = await gate(page, /\/api\/v1\/venue\/best-prices(\?|$)/);
  const close = page.getByTestId('venue-blotter').locator('tr[data-symbol="BTC-PERP"]').getByTestId('venue-close');
  const review = page.getByTestId('venue-close-review');
  await close.locator('input').fill('50');
  const half = close.getByRole('button', { name: 'Close 50%', exact: true });

  await half.click();
  await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  await expect(review.getByTestId('venue-session-ready')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);

  fees.shut();
  await half.hover();
  await page.mouse.down();
  await expect(page.getByTestId('venue-close-reading')).toHaveText('Reading the price. Keep holding, or let go to cancel.');
  await page.mouse.move(700, 300);
  await expect(close.getByTestId('venue-close-let-go')).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  const feesTooLate = page.waitForResponse(FEES);
  fees.open();
  await feesTooLate;
  await expect(half).toBeEnabled();
  expect(world.intents).toEqual([]);

  for (const backOut of [
    () => page.keyboard.press('Escape'),
    () => page.mouse.wheel(0, 40),
    () => page.mouse.down({ button: 'right' }).then(() => page.mouse.up({ button: 'right' })),
  ]) {
    const read = page.waitForResponse(FEES);
    await half.hover();
    await page.mouse.down();
    await read;
    prices.shut();
    await expect(page.getByTestId('venue-close-holding')).toBeVisible();
    await backOut();
    await expect(close.getByTestId('venue-close-let-go')).toBeVisible();
    prices.open();
    await page.mouse.up();
    await expect(review).toHaveCount(0);
  }
  expect(world.intents).toEqual([]);

  const feesRead = page.waitForResponse(FEES);
  await half.hover();
  await page.mouse.down();
  await feesRead;
  prices.shut();
  await expect(page.getByTestId('venue-close-holding')).toContainText(
    'Keep holding: Sell 0.125 BTC at the market, never worse than 58,493 ',
  );
  await expect(page.getByTestId('venue-close-holding')).toBeInViewport({ ratio: 1 });
  prices.open();
  await expect(close.getByTestId('venue-close-outcome')).toBeInViewport({ ratio: 1 });
  await page.mouse.up();
  await expect(review).toHaveCount(0);
  expect(world.sent).toHaveLength(1);
  expect(world.intents.map(({ side, amount, reduceOnly }) => [side, amount, reduceOnly])).toEqual([['sell', '0.125', true]]);
});
