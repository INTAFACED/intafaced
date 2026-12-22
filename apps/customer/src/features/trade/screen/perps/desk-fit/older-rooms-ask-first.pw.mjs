import { openDesk, routeOwnerSignedReview, useDemoNode, venueAsks } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
const whole = async (page, sheet) => {
  const box = await sheet.boundingBox();
  const { width, height } = page.viewportSize();
  expect(box.x, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.y, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, JSON.stringify(box)).toBeLessThanOrEqual(width + 0.5);
  expect(box.y + box.height, JSON.stringify(box)).toBeLessThanOrEqual(height + 0.5);
};

const BUY_BTC = `0x${'810001'.padStart(32, '0')}`;
const STOP_ON_BTC = `0x${'810004'.padStart(32, '0')}`;
const openRow = (page, id) => page.getByTestId('venue-open-orders').locator(`tr[data-client-order-id="${id}"]`);

const ROOMS = [
  {
    name: 'the orders room',
    path: '/trade/orders?product=venue&view=open',
    size: [1440, 900],
    press: (page) => openRow(page, STOP_ON_BTC).getByRole('button', { name: 'Cancel', exact: true }),
    ordinary: (page) => openRow(page, BUY_BTC).getByRole('button', { name: 'Cancel', exact: true }),
    review: 'protect-cancel-review',
    confirm: 'Confirm cancel',
    back: 'Keep it',
    picture: 'orders-room-stop-cancel',
  },
  {
    name: 'the trade page on a phone',
    path: '/trade/buy',
    size: [390, 844],
    before: async (page) => {
      const sheet = page.getByRole('button', { name: 'Close dialog', exact: true });
      await sheet.click({ timeout: 20_000 });
    },
    press: (page) =>
      page
        .getByTestId('trade-orders')
        .getByRole('button', { name: /^Cancel: Stop loss, BTC/ })
        .first(),
    ordinary: (page) =>
      page
        .getByTestId('trade-orders')
        .getByRole('button', { name: /^Cancel the Buy order for BTC/ })
        .first(),
    review: 'protect-cancel-review',
    confirm: 'Confirm cancel',
    back: 'Keep it',
    picture: 'phone-trade-stop-cancel',
  },
  {
    name: 'the risk room',
    path: '/trade/risk',
    size: [1440, 900],
    press: (page) => page.getByRole('button', { name: 'Cancel all orders', exact: true }),
    review: 'venue-cancel-ask',
    confirm: /^Cancel \d+ orders?/,
    back: 'Keep my orders',
    picture: 'risk-room-cancel-everything',
  },
  {
    name: 'the positions room',
    path: '/trade/positions',
    size: [1440, 900],
    press: (page) => page.getByRole('button', { name: 'Close all positions', exact: true }),
    review: 'venue-flatten-review',
    confirm: /^Confirm and close \d+$/,
    back: 'Keep them open',
    picture: 'positions-room-close-all',
  },
];

for (const room of ROOMS)
  // Catches: a room outside the desk that takes a stop off, cancels many or closes on the first press, whose review is cut off by the window or sends on going back, or that asks before an ordinary cancel; a render test draws no page around it.
  test(`${room.name} at ${room.size.join('x')} shows the desk's review whole, sends nothing, and going back leaves everything as it was`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const asked = venueAsks(page);
    await openDesk(
      page,
      ...room.size,
      async () => {
        await routeBusyAccount(page);
        await routeOwnerSignedReview(page);
      },
      room.path,
    );
    await room.before?.(page);
    const key = room.press(page);
    await expect(key).toBeEnabled({ timeout: 30_000 });
    await key.click();
    const review = page.getByTestId(room.review);
    await expect(review).toBeVisible({ timeout: 20_000 });
    await expect(review.getByRole('button', { name: room.confirm })).toBeEnabled({ timeout: 20_000 });
    await whole(page, review);
    await shot(page, room.picture);
    expect(asked.sent).toEqual([]);
    await review.getByRole('button', { name: room.back, exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(key).toBeEnabled();
    expect(asked.sent).toEqual([]);
    if (!room.ordinary) return;
    await room.ordinary(page).click();
    await expect.poll(() => asked.sent.length, { timeout: 20_000 }).toBe(1);
    expect(asked.sent[0].body.intent).toMatchObject({ kind: 'cancel_orders', orders: [{ venueClientOrderId: BUY_BTC }] });
    expect(asked.sent[0].body).not.toHaveProperty('removesStop');
    await expect(review).toHaveCount(0);
  });
