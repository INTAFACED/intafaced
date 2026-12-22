import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { clearOfPriceScales, FIRED_AT, routeStopThatFires, STOP_ID } from '../testing/stop-fires.test-util.mjs';

useDemoNode();

// Catches: a stop that fires with nothing on the desk saying so, or standing in the history only under the time it was placed; unit tests see neither the live reads nor what lies over the desk.
test('desk at 1440x900: a stop that fires is told at once, with its price, its result and what is still open, and the history has the time it fired', async ({
  page,
}) => {
  let fired = false;
  await openDesk(page, 1440, 900, () => routeStopThatFires(page, () => fired));
  const blotter = page.getByTestId('perps-blotter');
  await expect(blotter.getByTestId('venue-positions').getByRole('row').nth(1)).toBeVisible();
  const notice = page.locator('[data-slot="toast"]').filter({ hasText: 'BTC-PERP Stop filled' });
  await expect(notice).toHaveCount(0);

  fired = true;
  await expect(notice).toBeVisible({ timeout: 20_000 });
  for (const words of ['0.25 BTC left after fill', 'Sold 0.1 BTC at 57,120', 'Trigger 57,125', 'Result −51.82 USDC', 'Fees 2.8 USDC'])
    await expect(notice).toContainText(words);
  expect(await clearOfPriceScales(notice), 'the notice leaves every price scale to be read').toBe(true);
  const [ink, quiet, ground] = await page
    .locator('[data-slot="toast"]')
    .first()
    .evaluate((note) =>
      [
        getComputedStyle(note.querySelector('[data-part="title"]')).color,
        getComputedStyle(note.querySelector('[data-part="body"]')).color,
        getComputedStyle(note).backgroundColor,
      ].map((colour) => {
        const [r, g, b] = colour.match(/[\d.]+/g).map(Number);
        const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * x + 0.7152 * y + 0.0722 * z;
      }),
    );
  for (const words of [ink, quiet])
    expect((Math.max(words, ground) + 0.05) / (Math.min(words, ground) + 0.05), 'the notice reads on its ground').toBeGreaterThan(4.5);
  await blotter.locator('.lit-segmented > button', { hasText: /^History/ }).click();
  await blotter.getByRole('button', { name: 'Orders', exact: true }).click();
  const row = blotter.locator(`tr[data-client-order-id="${STOP_ID}"]`).first();
  await expect(row.locator('[data-cell="time"] time')).toHaveAttribute('datetime', FIRED_AT);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/stop-fired-told.png` });

  await page.reload();
  await expect(blotter.getByTestId('venue-positions').getByRole('row').nth(1)).toBeVisible();
  await expect(notice).toHaveCount(0);
});
