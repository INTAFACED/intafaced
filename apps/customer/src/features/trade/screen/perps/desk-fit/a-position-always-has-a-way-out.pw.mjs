import { across, hiddenText, openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
const drawnOver = (locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [0.1, 0.5, 0.9]
      .map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2))
      .filter((top) => top !== el && !el.contains(top))
      .map((top) => (top ? `${top.tagName}.${top.className} "${top.textContent}"` : 'out of view'));
  });

// Catches: a close or a reverse with no trading session running that ends at a sentence, an answer that ends below the edge of its panel (#16702) or is drawn over the Close key and its percent, or a reverse that leaves the new position without a stop and no way to one; only a laid-out desk shows any of it.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: with no trading session, a position closes and turns round from its own row, in one review and one confirm`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    let world;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      world = await routeSessionVenue(page);
    });
    const row = page.getByTestId('venue-blotter').getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]');
    const close = row.getByTestId('venue-close');
    const percent = close.locator('input');
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(percent).toHaveValue('100');
    await percent.fill('40');
    const closeKey = close.getByRole('button', { name: 'Close 40%', exact: true });
    await closeKey.click();
    const review = page.getByTestId('venue-close-review');
    await expect(review.getByRole('button', { name: 'Start trading session', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(review.getByRole('button', { name: 'Confirm close', exact: true })).toHaveCount(0);
    await shot(page, `close-starts-session-${width}`);
    await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Check before you sign', exact: true })
      .getByRole('button', { name: 'Continue in wallet', exact: true })
      .click({ timeout: 20_000 });
    await expect(review.getByTestId('venue-session-ready')).toBeFocused({ timeout: 20_000 });
    expect(world.intents).toEqual([]);
    await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(world.sent).toHaveLength(1);

    const outcome = close.getByTestId('venue-close-outcome');
    await expect(outcome).toBeVisible();
    await expect.poll(() => hiddenText(outcome), { message: 'the whole answer can be read without scrolling' }).toEqual([]);
    await shot(page, `close-answer-in-row-${width}`);
    expect(await drawnOver(closeKey)).toEqual([]);
    expect(await drawnOver(percent)).toEqual([]);
    expect(await drawnOver(row.getByRole('button', { name: 'Reverse BTC-PERP' }))).toEqual([]);
    expect(across(await outcome.boundingBox(), await page.getByTestId('venue-blotter').boundingBox())).toBe(true);
    expect((await percent.boundingBox()).width).toBeGreaterThanOrEqual(36);

    await closeKey.click();
    await expect(review.getByTestId('venue-close-same-again')).toBeVisible({ timeout: 20_000 });
    await review.getByRole('button', { name: 'Confirm close', exact: true }).click();
    await expect(review).toHaveCount(0);
    expect(world.sent).toHaveLength(2);
    expect(world.sent[1]).toEqual(world.sent[0]);

    await row.getByRole('button', { name: 'Reverse BTC-PERP' }).click();
    const reverse = page.getByRole('dialog', { name: 'Reverse BTC-PERP' });
    const sign = reverse.getByRole('button', { name: 'Sign the reverse', exact: true });
    await expect(sign).toBeVisible({ timeout: 20_000 });
    await expect(reverse.getByTestId('reverse-leaves-no-stop')).toContainText('the venue drops them when it closes');
    await shot(page, `reverse-review-${width}`);
    await sign.click();
    await expect(reverse.getByTestId('reverse-outcome')).toContainText('now 0.25 BTC short', { timeout: 20_000 });
    await expect(sign).toHaveCount(0);
    expect(world.sent).toHaveLength(3);
    expect(world.intents.at(-1).orders.map((one) => [one.side, one.amount, one.reduceOnly])).toEqual([
      ['sell', '0.25', true],
      ['sell', '0.25', false],
    ]);
    await shot(page, `reverse-done-${width}`);
    await reverse.getByRole('button', { name: 'Set a stop for the short', exact: true }).click();
    await expect(reverse).toHaveCount(0);
    const exits = page.getByRole('dialog', { name: 'Exit orders for BTC-PERP' });
    await expect(exits.getByRole('button', { name: /^Stop (loss|market)$/, pressed: true })).toBeVisible();
    await expect(exits.getByRole('textbox', { name: 'Size to close' })).toHaveValue('0.25');
  });
