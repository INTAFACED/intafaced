import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const HALF = '0.125';

// Catches: a hold that closes without a session, twice, or after it was let go, and a key whose hold draws nothing; only a real browser has the pointer, the fill and the desk laid out together.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: Half held on a position's row closes half once, and a hold let go or without a session sends nothing`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const world = { ...sessionWorld(), lost: 0, closeSlippageBps: 1_000 };
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      await routeSessionVenue(page, world);
    });
    const positions = page.getByTestId('venue-blotter').getByTestId('venue-positions');
    const row = positions.locator('tr[data-symbol="BTC-PERP"]');
    const half = row.getByRole('button', { name: 'Half of BTC-PERP long, close', exact: true });
    const hint = page.getByTestId('hold-hint');
    const review = page.getByTestId('venue-close-review');
    const shot = async (name) => {
      if (!process.env.PERPS_FIT_SHOTS) return;
      const [box, line] = [await positions.boundingBox(), await row.boundingBox()];
      const y = Math.max(0, line.y - 130);
      const clip = { x: box.x, y, width: Math.min(box.width, width - box.x), height: Math.min(height - y, 210) };
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png`, clip });
    };

    await expect(half).toHaveAttribute('data-hold', 'review', { timeout: 30_000 });
    await half.hover();
    await expect(hint).toHaveText('Review only. Trading session required.');
    await shot('hold-no-session');
    await half.click();
    await expect(review).toBeVisible({ timeout: 20_000 });
    await expect(review.locator('[data-line="close-size"]')).toContainText(HALF);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    expect(world.intents).toEqual([]);

    await page.getByTestId('venue-session-offer').getByRole('button', { name: 'Start trading session', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Check before you sign', exact: true })
      .getByRole('button', { name: 'Continue in wallet', exact: true })
      .click({ timeout: 20_000 });
    await expect(half).toHaveAttribute('data-hold', 'can', { timeout: 20_000 });
    const sentBefore = world.sent.length;
    await positions.locator('thead').hover();
    await shot('row-at-rest');
    await half.hover();
    await expect(hint).toHaveText(`Press to review. Hold to close ${HALF} BTC without review.`);
    await shot('row-hint');

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      const wait = window.setTimeout;
      window.TEST_wait = wait;
      window.setTimeout = (fn, ms, ...rest) => wait(fn, ms === 650 ? 60_000 : ms, ...rest);
    });
    await page.mouse.down();
    await expect(half).toHaveAttribute('data-holding', 'true');
    await expect(hint).toContainText(`Hold to close ${HALF} BTC`);
    await expect(hint).toContainText('Release to cancel');
    const filling = await half.evaluate((key) => {
      const fills = key.getAnimations().filter((one) => one.effect?.getComputedTiming().duration === 650);
      for (const one of fills) {
        one.pause();
        one.currentTime = 325;
      }
      return { fills: fills.length, at: getComputedStyle(key).backgroundSize };
    });
    expect(filling.fills).toBeGreaterThan(0);
    expect(filling.at).toMatch(/^50% /);
    await shot('hold-half-way');
    await page.mouse.move(0, 0);
    await expect(half).not.toHaveAttribute('data-holding', 'true');
    await expect(hint).toHaveText('Cancelled. Nothing sent.');
    await page.mouse.up();
    await page.evaluate(() => {
      window.setTimeout = window.TEST_wait;
    });
    await expect(hint).toHaveCount(0);
    expect(world.sent).toHaveLength(sentBefore);

    await half.hover();
    await page.mouse.down();
    await expect.poll(() => world.sent.length, { timeout: 20_000 }).toBe(sentBefore + 1);
    await expect(hint).toHaveText(`Closed ${HALF} BTC. ${HALF} BTC left.`);
    await shot('hold-filled');
    await page.mouse.up();
    await expect(page.getByTestId('held-close-said')).toContainText(`BTC-PERP: Closed ${HALF} BTC.`);
    await expect(review).toHaveCount(0);
    expect(world.sent).toHaveLength(sentBefore + 1);
    expect(world.intents.at(-1)).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      amount: HALF,
      reduceOnly: true,
      timeInForce: 'IOC',
    });
  });
