import { openDesk, publishLiveFigures, routeOwnerSignedReview, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { busyAccount, routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const JUST_MOVED = 'The list just moved, so this press did nothing. Press again.';
const GONE = 'This position is no longer open on this side, so nothing was sent.';

/** The desk with a trading session, and a list that can lose a position by itself. */
async function deskWithSession(page, width, height) {
  const account = busyAccount();
  let world;
  await openDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page, account);
    await routeOwnerSignedReview(page);
    world = await routeSessionVenue(page, { ...sessionWorld(), lost: 0 }, { closeSlippageBps: 50, cancelsPerAction: 10 });
    const best = { bid: '100', ask: '100.1' };
    await page.route(/\/api\/v1\/venue\/best-prices\?.*symbol=X/, (route) =>
      route.fulfill({
        json: {
          venueId: 'test',
          asOf: new Date(DEMO_NOW).toISOString(),
          value: { symbol: new URL(route.request().url()).searchParams.get('symbol'), ...best },
          slippageCapBps: { known: true, value: '50' },
        },
      }),
    );
  });
  if (width < 600) await showPart(page, 'Positions');
  const list = page.getByTestId('venue-positions');
  const row = (base) => list.locator(`tr[data-symbol="${base}-PERP"]`);
  const close = (base) => row(base).getByTestId('venue-close').getByRole('button');
  const review = page.getByTestId('venue-close-review');
  await close('BTC').click();
  await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  await expect(review.getByTestId('venue-session-ready')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  // The review gave the focus back to its row, and the list stands still for whoever has the focus in it.
  const leaves = async (base) => {
    account.positions.splice(
      account.positions.findIndex((one) => one.symbol === `${base}-PERP`),
      1,
    );
    // Looks at every frame. `expect` looks once a second, and a press that comes that late is a good one again.
    await page.waitForFunction((still) => !document.querySelector(still), `[data-testid="venue-positions"] tr[data-symbol="${base}-PERP"]`);
  };
  return { world, account, list, row, close, review, leaves };
}

const middle = async (key) => {
  const { x, y, width, height } = await key.boundingBox();
  return [x + width / 2, y + height / 2];
};
const closed = (world) => world.intents.map(({ symbol, side, amount }) => [symbol, side, amount]);

// Catches: a hold that closes the position below the one it was aimed at, because the row above went while the pointer lay still; and the
// result of a first close that pushes the next key from under a hold that already runs. Only a real page moves a row under a pointer.
test('a second position is closed right after the first, also while the first one leaves the list', async ({ page }) => {
  const { world, list, close, row, leaves } = await deskWithSession(page, 1710, 1107);
  const next = await middle(close('XCRS'));
  await page.mouse.move(...(await middle(close('ETH'))));
  await page.mouse.down();
  await expect.poll(() => world.sent.length).toBe(1);
  await page.mouse.up();
  await page.mouse.move(...next);
  await page.mouse.down();
  await expect(row('ETH').getByTestId('venue-close-outcome')).toBeVisible();
  expect(await middle(close('XCRS'))).toEqual(next);
  await expect.poll(() => world.sent.length).toBe(2);
  await page.mouse.up();

  const third = await middle(close('XRSK'));
  await page.mouse.move(...third);
  await leaves('ETH');
  await leaves('XCRS');
  await expect(list.locator('tr[data-gone]')).toHaveText([/^ETH-PERP\s*No longer open/, /^XCRS-PERP\s*No longer open/]);
  await page.mouse.down();
  await expect.poll(() => world.sent.length).toBe(3);
  await page.mouse.up();
  expect(closed(world)).toEqual([
    ['ETH-PERP', 'buy', '3'],
    ['XCRS-PERP', 'sell', '40'],
    ['XRSK-PERP', 'buy', '1250.5'],
  ]);
  await page.mouse.move(600, 400);
  await expect(list.locator('tr[data-gone]')).toHaveCount(0);
});

// Catches: a press, held or not, that lands on the row that took the place of the one that was there a moment ago.
test('a press where another position stood a moment ago does nothing and says so, and the next one holds', async ({ page }) => {
  const { world, list, close, review, leaves } = await deskWithSession(page, 1710, 1107);
  const eth = await middle(close('ETH'));
  await page.mouse.move(600, 400);
  await leaves('ETH');
  await page.mouse.move(...eth);
  await page.mouse.down();
  await expect(page.getByTestId('list-press-refused')).toHaveText(JUST_MOVED);
  await expect(page.getByTestId('list-press-refused')).toBeInViewport({ ratio: 1 });
  // It stays pressed for as long as the words are there, much longer than a hold takes.
  await expect(page.getByTestId('list-press-refused')).toHaveCount(0, { timeout: 10_000 });
  await page.mouse.up();
  await expect(review).toHaveCount(0);
  expect(world.intents).toEqual([]);
  await page.mouse.down();
  await expect(list.getByTestId('venue-close-outcome')).toHaveText('Close of 40 XCRS: Filled on the venue.');
  await page.mouse.up();
  expect(closed(world)).toEqual([['XCRS-PERP', 'sell', '40']]);
});

// Catches: Close that does nothing right after the first position came, because the line that said "none open" had stood there.
test('Close opens its review at once on a position that has just come into an empty list', async ({ page }) => {
  const { account, list, close, review, row } = await deskWithSession(page, 1440, 900);
  const [first] = account.positions.splice(0);
  await expect(list.locator('tr[data-symbol]')).toHaveCount(0);
  await page.mouse.move(600, 400);
  await expect(list.locator('tr[data-gone]')).toHaveCount(0);
  account.positions.push(first);
  const base = first.symbol.replace('-PERP', '');
  await row(base).getByTestId('venue-close').getByRole('textbox').fill('50');
  await close(base).click();
  await expect(review).toBeVisible();
  await expect(page.getByTestId('list-press-refused')).toHaveCount(0);
});

// Catches: Close that does nothing right after the window with a position's stops was shut, because its lines had stood there.
test('Close opens its review at once after the window with the exit orders is shut', async ({ page }) => {
  const { row, close, review } = await deskWithSession(page, 1440, 700);
  await row('BTC').getByRole('button', { name: 'Exit orders BTC-PERP', exact: true }).click();
  const exits = page.getByRole('dialog').filter({ has: page.locator('li[data-status="armed"]') });
  await expect(exits.locator('li[data-status="armed"]').first()).toBeVisible();
  const at = await middle(close('BTC'));
  // Its lines have to stand where Close is, or this proves nothing.
  const lines = await exits
    .locator('li')
    .evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ top, bottom }) => [top, bottom]));
  expect(
    lines.some(([top, bottom]) => top <= at[1] && at[1] < bottom),
    JSON.stringify({ at, lines }),
  ).toBe(true);
  await exits.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await close('BTC').click();
  await expect(page.getByTestId('list-press-refused')).toHaveCount(0);
  await expect(review).toBeVisible();
});

// Catches: a tick on a waiting order that is refused because the order above it has just gone.
test('an order can be ticked at once after the one above it went', async ({ page }) => {
  const { account } = await deskWithSession(page, 1710, 1107);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
  const list = page.getByTestId('venue-open-orders');
  const row = (n) => list.locator(`tr[data-client-order-id$="${n}"]`);
  await expect(row('810001')).toHaveCount(1);
  await page.mouse.move(600, 400);
  account.orders.splice(2, 1);
  await expect(row('810003')).toHaveCount(0);
  await row('810001').getByRole('checkbox').check({ timeout: 1_000 });
  await expect(page.getByTestId('list-press-refused')).toHaveCount(0);
});

// Catches: a hold that ends without a word because the position was closed elsewhere: its row took the sentence along.
test('a position that is closed elsewhere while it is held says that nothing was sent, and it can still be read', async ({ page }) => {
  const { world, row, close, leaves } = await deskWithSession(page, 1710, 1107);
  await page.mouse.move(...(await middle(close('ETH'))));
  await page.mouse.down();
  await expect(page.getByTestId('venue-close-reading').or(page.getByTestId('venue-close-holding'))).toBeVisible();
  await Promise.all([leaves('ETH'), expect(page.locator('[data-slot="toast"]').filter({ hasText: GONE })).toHaveCount(1)]);
  await page.mouse.up();
  await page.mouse.move(600, 400);
  await expect(row('ETH')).toHaveCount(0);
  await expect(page.locator('[data-slot="toast"]').filter({ hasText: GONE })).toBeInViewport();
  expect(world.intents).toEqual([]);
});

// Catches: Enter that reaches another position's Close, or nothing at all, after the row that had the focus went.
test('Enter on Close of a position that went says so and stays there, and the next Tab stop is still the next position', async ({
  page,
}) => {
  const { world, list, close, review, leaves } = await deskWithSession(page, 1710, 1107);
  await page.mouse.move(600, 400);
  await close('ETH').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await leaves('ETH');
  const went = list.locator('tr[data-gone]').getByTestId('venue-close').getByRole('button');
  await expect(went).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('list-press-refused')).toHaveText('This is no longer open, so this press did nothing.');
  await expect(review).toHaveCount(0);
  await expect(went).toBeFocused();
  expect(world.intents).toEqual([]);
});

// Catches: the same in the list of waiting orders, where Cancel goes out at once.
test('Cancel reaches the waiting order it was aimed at when the one above it goes', async ({ page }) => {
  const { world, account } = await deskWithSession(page, 1710, 1107);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
  const list = page.getByTestId('venue-open-orders');
  const row = (n) => list.locator(`tr[data-client-order-id$="${n}"]`);
  const cancel = (n) => row(n).getByRole('button', { name: 'Cancel', exact: true });
  await expect(list.locator('tbody tr').nth(1)).toHaveAttribute('data-client-order-id', /810001$/);
  await page.mouse.move(...(await middle(cancel('810001'))));
  const [first] = account.orders.splice(2, 1);
  expect(first.venueOrderId).toBe('810003');
  await expect(row('810003')).toHaveCount(0);
  // Its name isn't in the first cell here: the box to pick it stands before it.
  await expect(list.locator('tr[data-gone]').getByText('No longer open')).toHaveCSS('visibility', 'visible');
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => world.intents.length).toBe(1);
  expect(world.intents[0].orders.map((one) => one.venueClientOrderId)).toEqual([expect.stringMatching(/810001$/)]);
});

test.describe('on a phone', () => {
  test.use({ isMobile: true, hasTouch: true });

  // Catches: a finger, which is nowhere until it presses, that holds the card that just moved to where it was aimed.
  test('a finger where another position stood a moment ago sends nothing and says so; a moment later it holds', async ({ page }) => {
    const { world, close, leaves, row } = await deskWithSession(page, 390, 844);
    const finger = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => finger.send('Input.dispatchTouchEvent', { type, touchPoints });
    // Safari on an iPhone doesn't scroll along when something above goes, as this browser does.
    await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
    await row('ETH').getByTestId('venue-close').locator('input').fill('100');
    await page.evaluate(() => document.activeElement.blur());
    await close('BTC').evaluate((key) => key.scrollIntoView({ block: 'center' }));
    // This scroll can bring the list under the mouse that pressed the keys above. Until the list looks again, within a quarter of a
    // second, it keeps the card of a position that goes, and the next one stays below the screen. After an answer the next is 2 s away.
    await page.waitForResponse(/\/api\/v1\/venue\/positions(\?|$)/);
    await leaves('BTC');
    const [x, y] = await middle(close('ETH'));
    await touch('touchStart', [{ x, y }]);
    await expect(page.getByTestId('list-press-refused')).toHaveText(JUST_MOVED);
    await expect(page.getByTestId('list-press-refused')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('list-press-refused')).toHaveCount(0, { timeout: 10_000 });
    await touch('touchEnd', []);
    expect(world.intents).toEqual([]);
    await touch('touchStart', [{ x, y }]);
    await expect(row('ETH').getByTestId('venue-close-outcome')).toBeVisible();
    await touch('touchEnd', []);
    expect(closed(world).map(([symbol]) => symbol)).toEqual(['ETH-PERP']);
  });
});
