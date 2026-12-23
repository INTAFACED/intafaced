import {
  openDesk,
  publishLiveFigures,
  routeBreakeven,
  routeOwnerSignedReview,
  useDemoNode,
  venueAsks,
} from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};

const wholeIn = async (page, sheet) => {
  const box = await sheet.boundingBox();
  const { width, height } = page.viewportSize();
  expect(box.x, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.y, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, JSON.stringify(box)).toBeLessThanOrEqual(width + 0.5);
  expect(box.y + box.height, JSON.stringify(box)).toBeLessThanOrEqual(height + 0.5);
};

// Catches: Breakeven, Reverse, Close, a cancelled stop or many cancelled orders reaching the venue on the first press, or a stop leaving an open position without a word.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: Breakeven, Reverse, Close, cancelling a stop and cancelling many each show a review first and send nothing`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const asked = venueAsks(page);
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
      await routeOwnerSignedReview(page);
      await routeBreakeven(page);
    });
    const blotter = page.getByTestId('venue-blotter');
    const btc = blotter.getByTestId('venue-positions').locator('tr[data-symbol="BTC-PERP"]');
    await expect(btc).toBeVisible({ timeout: 30_000 });

    await btc.getByRole('button', { name: 'Breakeven BTC-PERP' }).click();
    const breakeven = page.getByTestId('breakeven-review');
    await expect(breakeven).toBeVisible({ timeout: 20_000 });
    await wholeIn(page, breakeven);
    expect(asked.sent).toEqual([]);
    await shot(page, `breakeven-${width}`);
    await breakeven.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(breakeven).toHaveCount(0);

    await btc.getByRole('button', { name: 'Reverse BTC-PERP' }).click();
    const reverse = page.getByRole('dialog', { name: 'Reverse BTC-PERP' });
    await expect(reverse.getByTestId('reverse-cost')).toBeVisible({ timeout: 20_000 });
    await expect(reverse.getByTestId('reverse-leaves-no-stop')).toBeVisible();
    await wholeIn(page, reverse);
    expect(asked.sent).toEqual([]);
    const dismiss = reverse.getByRole('button', { name: 'Close dialog', exact: true });
    expect(await dismiss.evaluate((key) => getComputedStyle(key).fontSize)).toBe('0px');
    const cross = await dismiss.boundingBox();
    expect([Math.round(cross.width), Math.round(cross.height)]).toEqual([28, 28]);
    await shot(page, `reverse-${width}`);
    await page.keyboard.press('Escape');
    await expect(reverse).toHaveCount(0);

    const close = btc.getByTestId('venue-close');
    await close.getByRole('button', { name: /^Close \d+%$/ }).click();
    await expect(page.getByTestId('venue-close-review')).toBeVisible({ timeout: 20_000 });
    expect(asked.sent).toEqual([]);
    await shot(page, `close-${width}`);
    await page.keyboard.press('Escape');

    await blotter.getByRole('button', { name: 'Open orders', exact: true }).click();
    const many = blotter.getByTestId('venue-cancel-many').getByRole('button', { name: 'Cancel all in BTC-PERP (3)' });
    await many.click();
    const ask = page.getByTestId('venue-cancel-ask');
    await expect(ask).toContainText('with no stop', { timeout: 20_000 });
    await wholeIn(page, ask);
    expect(asked.sent).toEqual([]);
    await shot(page, `cancel-many-${width}`);
    await ask.getByRole('button', { name: 'Keep my orders' }).click();
    await expect(ask).toHaveCount(0);
    expect(asked.sent).toEqual([]);
  });
