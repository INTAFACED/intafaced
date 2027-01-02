// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testDeposit, testVenue, venueInfo, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { signedOnVenue, venueAt, venueNow } from './venue-door.mjs';
import { answer, closeHalf, expectFront, fillTicket, openToTrade, review, send, theTrade, windowsAway } from './next-front.mjs';
import { allow, button, coin, openReview } from './next-phone.mjs';

const run = nextVenue('quiet', { secondUser: true });
const market = 'BTC-PERP';
const wait = { timeout: 30_000 };
const submitted = '**/api/v1/venue/submit';

/** TEST setup: enough for an order that is larger than the whole book. */
async function rich() {
  const { owner, privateKey } = await wallet(market);
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'USDC', '2000000', `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await freshBook();
  return { owner, privateKey };
}
/** TEST setup: a large order took the whole book. */
const freshBook = () => set('/test/ladder-mid', { price: '60000' });
const entries = async (owner) =>
  (await venueRecord(owner, '/order-history')).value.filter(
    ({ order }) => !order.reduceOnly && !order.trigger && toUnits(order.filled) > 0n,
  ).length;
const set = async (path, body) => expect((await testVenue(path, { symbol: market, ...body })).status).toBe(200);
/** The exchange changes its mind while the signed order is on its way: what it answers then is its own. */
async function meanwhile(page, before, after, doing) {
  await page.route(submitted, async (route) => {
    await before();
    const response = await route.fetch();
    await after();
    await route.fulfill({ response });
  });
  await doing();
  await page.unroute(submitted);
}
const halted = [() => set('/test/market-status', { status: 'halted' }), () => set('/test/market-status', { status: 'trading' })];
/** The entry fills, and its stop is gone at the exchange before the app hears the answer. The other stops lie lower and stand. */
const stopGone = (owner, privateKey) => [
  async () => {},
  async () => {
    const stops = async () =>
      (await venueRecord(owner, '/open-orders')).value.filter((o) => o.trigger && toUnits(o.trigger.price) === toUnits(HIGHER));
    const orders = (await stops()).map((o) => ({ symbol: market, venueClientOrderId: o.venueClientOrderId }));
    expect(orders).toHaveLength(1);
    // TEST setup: it takes this cancel by the order's own name only while it offers several in one.
    await venueAt('/test/switches', { cancelsPerAction: 20 });
    await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), { kind: 'cancel_orders', orders });
    await venueAt('/test/switches', { cancelsPerAction: null });
    // Like a real one, it can still list a cancelled order at the next look.
    await expect.poll(stops, wait).toEqual([]);
  },
];
const HIGHER = '59000';

// Catches: a receipt that stands over the desk after an order, and a refusal, a part fill or a missing stop that is gone before anybody saw it.
test('ten orders go out as fast as somebody types, and what went wrong afterwards is still there', async ({ page }, info) => {
  test.setTimeout(420_000);
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 1710, height: 980 });
  const { owner, privateKey } = await rich();
  await openToTrade(page, run.read().listed, privateKey);
  // The very first receipt is a whole one.
  await fillTicket(page, { market, side: 'long', size: '0.01', stop: '57000' });
  const buy = theTrade(page);
  expect(await review(buy)).toMatchObject({ sends: true });
  await send(buy);
  expect(await answer(buy)).toMatchObject({ result: 'accepted' });
  await windowsAway(page);

  const size = page.locator('.field[data-label="Size"] input').first();
  const confirm = page.locator('dialog.review .confirmFoot').getByRole('button', { name: /^Confirm/ });
  const window = page.locator('dialog[open]');
  /** One order by the keyboard alone, at the speed of a hand. */
  const order = async (amount) => {
    await size.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(amount, { delay: 50 });
    await page.keyboard.press('Enter');
    await expect(confirm).toBeEnabled(wait);
    await page.keyboard.press('Enter');
    await expect(window, 'nothing stands over the desk').toHaveCount(0, wait);
  };
  const before = await entries(owner);
  const began = Date.now();
  for (let i = 0; i < 10; i++) await order('0.01');
  info.annotations.push({ type: 'ten orders', description: `${Date.now() - began} ms` });
  await expect.poll(() => entries(owner), wait).toBe(before + 10);
  await expect(page.locator('.sentOne[data-sent="accepted"]'), 'ten good orders are one line').toHaveCount(1);
  const picture = async (name) => info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  await picture('after ten orders');

  const wrong = page.locator('.sentOne[role="alert"]');
  await meanwhile(page, ...halted, () => order('0.01'));
  await expect(wrong.filter({ hasText: 'Buy 0.01 BTC: declined' })).toBeVisible(wait);
  await page.locator('.field[data-label="Stop loss price"] input').first().fill(HIGHER);
  await meanwhile(page, ...stopGone(owner, privateKey), () => order('0.02'));
  const bare = wrong.filter({ hasText: 'has no stop loss', hasNotText: / of 9 BTC/ });
  await expect(bare).toBeVisible(wait);
  // A good one after them takes neither away.
  await order('0.01');
  await order('9');
  const part = wrong.filter({ hasText: /^Bought [\d.]+ of 9 BTC/ });
  for (const one of [wrong.filter({ hasText: 'declined' }), bare, part]) await expect(one).toBeVisible(wait);
  // A good one after all of them comes and goes by itself, and takes none along.
  const half = closeHalf(page, market);
  expect(await review(half)).toMatchObject({ sends: true });
  await send(half);
  const good = page.locator('.sentGood .sentOne[data-sent="accepted"]');
  await expect(good).toHaveCount(1, wait);
  await expect(good).toHaveCount(0, wait);
  for (const one of [wrong.filter({ hasText: 'declined' }), bare, part]) await expect(one).toBeVisible();
  await picture('what went wrong');
  await page.setViewportSize({ width: 5120, height: 1440 });
  await picture('what went wrong, on the widest screen');
  await page.setViewportSize({ width: 1710, height: 980 });
  await page.reload();
  await expectFront(page, 'next');
  for (const one of [wrong.filter({ hasText: 'declined' }), part]) await expect(one, 'nobody has seen it yet').toBeVisible(wait);
});

const { defaultBrowserType: _, ...phone } = devices['iPhone 15'];
// Catches: the same on the phone, where the page of the coin stays under the thumb.
test('on the phone the next order can begin at once, and what went wrong is still there', async ({ browser }, info) => {
  test.setTimeout(420_000);
  const context = await browser.newContext({ ...phone, viewport: { width: 393, height: 852 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await rich();
  const { chainId } = await venueInfo();
  const browserWallet = await installTestWallet(page, { privateKey, chainId });
  await signIn(page, run.read().other, '/verification');
  await coin(page);
  const asked = new Set();
  const order = async (worth, { first = false, stop = '57000' } = {}) => {
    const long = button(page, 'Long');
    const more = button(page, 'More');
    await expect(long.or(more).first()).toBeVisible(wait);
    if (!(await long.isVisible())) await more.tap();
    await long.tap();
    const sheet = page.getByRole('dialog', { name: 'Long Bitcoin', exact: true });
    await sheet.getByRole('textbox', { name: /^Worth/ }).fill(worth);
    await sheet.getByRole('textbox', { name: 'Stop loss, a price' }).fill(stop);
    await openReview(sheet, button(page, 'Review'), asked, browserWallet);
    const hold = button(page, /^Hold to long BTC$/i);
    await allow(page.getByRole('dialog', { name: 'Long BTC', exact: true }), hold, asked, browserWallet);
    await hold.click({ delay: 1200 });
    await expect(hold, 'the review has left').toHaveCount(0, wait);
    if (first) await button(page, 'Close this page').last().tap();
  };
  await order('600', { first: true });
  const before = await entries(owner);
  for (let i = 0; i < 10; i++) await order('600');
  await expect.poll(() => entries(owner), wait).toBe(before + 10);
  await expect(page.locator('.p-sent[data-sent="accepted"]')).toHaveCount(1);
  const wrong = page.locator('.p-sent[role="alert"]');
  await meanwhile(page, ...halted, () => order('600'));
  await meanwhile(page, ...stopGone(owner, privateKey), () => order('1200', { stop: HIGHER }));
  await order('540000');
  const part = /^Bought [\d.]+ of [\d.]+ BTC/;
  const all = [{ hasText: /declined/ }, { hasText: /has no stop loss/, hasNotText: part }, { hasText: part }].map((one) =>
    wrong.filter(one),
  );
  for (const one of all) await expect(one).toBeVisible(wait);
  // Also in the room behind the coin.
  await button(page, 'Close this page').last().tap();
  await expect(page.getByRole('dialog')).toHaveCount(0, wait);
  for (const one of all) await expect(one).toBeVisible();
  await info.attach('what went wrong on the phone', { body: await page.screenshot(), contentType: 'image/png' });
  await context.close();
});
