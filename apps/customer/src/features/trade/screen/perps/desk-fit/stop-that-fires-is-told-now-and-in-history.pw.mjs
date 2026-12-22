import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const ID = `0x${'5'.repeat(32)}`;
const FIRED_AT = new Date(DEMO_NOW - 60_000).toISOString();
const PLACED_AT = new Date(DEMO_NOW - 3 * 3_600_000).toISOString();

// Catches: a stop that fires with nothing on the desk saying so, or standing in the history only under the time it was placed; unit tests see neither the live reads nor what lies over the desk.
test('desk at 1440x900: a stop that fires is told at once, with its price, its result and what is still open, and the history has the time it fired', async ({
  page,
}) => {
  let fired = false;
  const answerOf = (route) => {
    const r = route.request();
    return demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
  };
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) => {
      const { status, json } = answerOf(route);
      const stopFill = {
        fillId: 'TEST-stop',
        venueClientOrderId: ID,
        symbol: 'BTC-PERP',
        side: 'sell',
        price: '57120',
        amount: '0.1',
        role: 'taker',
        venueFee: '2.5',
        builderFee: '0.3',
        feeAsset: 'USDC',
        realisedPnl: '-51.82',
        filledAt: FIRED_AT,
        positionBefore: '0.35',
      };
      return route.fulfill({ status, json: { ...json, value: fired ? [stopFill, ...json.value] : json.value } });
    });
    await page.route(/\/api\/v1\/venue\/orders\/history(\?|$)/, (route) => {
      const { status, json } = answerOf(route);
      const [first] = json.orders;
      const trigger = { price: '57125', source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: FIRED_AT, failure: null };
      const stop = {
        ...first.order,
        venueClientOrderId: ID,
        symbol: 'BTC-PERP',
        side: 'sell',
        type: 'market',
        status: 'filled',
        reduceOnly: true,
        amount: '0.1',
        filled: '0.1',
        remaining: '0',
        averagePrice: '57120',
        origin: 'stop',
        trigger,
      };
      return route.fulfill({
        status,
        json: { ...json, orders: fired ? [...json.orders, { order: stop, placedAt: PLACED_AT }] : json.orders },
      });
    });
  });
  const blotter = page.getByTestId('perps-blotter');
  await expect(blotter.getByTestId('venue-positions').getByRole('row').nth(1)).toBeVisible();
  await expect(page.getByText('Stop loss filled, BTC-PERP')).toHaveCount(0);

  fired = true;
  await expect(page.getByText('Stop loss filled, BTC-PERP')).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByText(/sold 0\.1 at 57,120\. Set to fire at 57,125\. Result −51\.82 USDC, fees 2\.8 USDC\. 0\.25 is still open\./),
  ).toBeVisible();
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
  const row = blotter.locator(`tr[data-client-order-id="${ID}"]`).first();
  await expect(row.locator('[data-cell="time"] time')).toHaveAttribute('datetime', FIRED_AT);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/stop-fired-told.png` });

  await page.reload();
  await expect(blotter.getByTestId('venue-positions').getByRole('row').nth(1)).toBeVisible();
  await expect(page.getByText('Stop loss filled, BTC-PERP')).toHaveCount(0);
});
