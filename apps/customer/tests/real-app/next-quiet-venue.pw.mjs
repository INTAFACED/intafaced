// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testDeposit, testVenue, testVenueMinuteHasRoom, venueInfo, venueRecord } from './venue.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { signedOnVenue, venueAt, venueNow } from './venue-door.mjs';
import {
  answer,
  closeHalf,
  expectFront,
  fillTicket,
  openToTrade,
  review,
  send,
  STEP_WEIGHT,
  theTrade,
  windowsAway,
} from './next-front.mjs';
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
  const sets = { kind: 'update_leverage', symbol: other.market, leverageBps: 50_000, marginMode: 'isolated' };
  await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), sets);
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
/** The exchange changes its mind while the signed order is on its way: what it answers then is its own. Leverage and the like go through before it. */
async function meanwhile(page, before, after, doing) {
  const orders = new Set();
  const prepared = (request) => {
    if (!new URL(request.url()).pathname.endsWith('/venue/prepare')) return;
    const { intent } = request.postDataJSON();
    if (/^place_orders?$/.test(intent?.kind)) orders.add(intent.clientOrderKey ?? intent.actionKey);
  };
  page.on('request', prepared);
  let heard;
  const answered = new Promise((done) => (heard = done));
  await page.route(submitted, async (route) => {
    if (!orders.has(route.request().postDataJSON().actionKey)) return route.continue();
    await before();
    const response = await route.fetch();
    await after();
    await route.fulfill({ response });
    heard();
  });
  await doing();
  // The review leaves after a second, also where the answer takes longer.
  await answered;
  await page.unroute(submitted);
  page.off('request', prepared);
}
const halted = [() => set('/test/market-status', { status: 'halted' }), () => set('/test/market-status', { status: 'trading' })];
/** ETH, where no stop of another order can cover it. */
const other = { market: 'ETH-PERP', side: 'long', size: '0.2', stop: '2900' };
/** The entry fills, and its stop is gone at the exchange before the app hears the answer. */
const stopGone = (owner, privateKey) => [
  async () => {},
  async () => {
    const stops = async () => (await venueRecord(owner, '/open-orders')).value.filter((o) => o.trigger && o.symbol === other.market);
    const orders = (await stops()).map((o) => ({ symbol: other.market, venueClientOrderId: o.venueClientOrderId }));
    expect(orders).toHaveLength(1);
    // TEST setup: it takes this cancel by the order's own name only while it offers several in one.
    await venueAt('/test/switches', { cancelsPerAction: 20 });
    await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), { kind: 'cancel_orders', orders });
    await venueAt('/test/switches', { cancelsPerAction: null });
    // Like a real one, it can still list a cancelled order at the next look.
    await expect.poll(stops, wait).toEqual([]);
  },
];
/** What ten orders and their pages read of the exchange. With less left of its minute it turns one of them down (#23141). */
const TEN_ORDERS = 16_000;
/** What the exchange lets us read in a minute, and what of it is spent. */
const spent = async () => (await testVenue('/test/switches', {})).body.appWeightMinute;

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
  await testVenueMinuteHasRoom(TEN_ORDERS);
  const before = await entries(owner);
  const began = Date.now(),
    had = await spent();
  for (let i = 0; i < 10; i++) await order('0.01');
  console.log(`ten orders: ${Date.now() - began} ms, and of what may be read in a minute`, had, await spent());
  await expect.poll(() => entries(owner), wait).toBe(before + 10);
  await expect(page.locator('.sentOne[data-sent="accepted"]'), 'ten good orders are one line').toHaveCount(1);
  const picture = async (name) => info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  await picture('after ten orders');
  await testVenueMinuteHasRoom(STEP_WEIGHT);

  const wrong = page.locator('.sentOne[role="alert"]');
  await meanwhile(page, ...halted, () => order('0.01'));
  await expect(wrong.filter({ hasText: 'Buy 0.01 BTC: declined' })).toBeVisible(wait);
  // The desk reads once a minute which markets are open. Did it read in that moment, it says so until the next time, and rightly takes no order.
  await expect(page.getByText('Trading is paused.'), 'the market is open again').toHaveCount(0, { timeout: 90_000 });
  await order('9');
  const part = wrong.filter({ hasText: /^Bought [\d.]+ of 9 BTC/ });
  await expect(part).toBeVisible(wait);
  await testVenueMinuteHasRoom(STEP_WEIGHT);
  await fillTicket(page, other);
  const eth = theTrade(page);
  expect(await review(eth)).toMatchObject({ sends: true });
  await meanwhile(page, ...stopGone(owner, privateKey), () => send(eth));
  const bare = wrong.filter({ hasText: 'ETH has no stop loss' });
  for (const one of [wrong.filter({ hasText: 'declined' }), bare, part]) await expect(one).toBeVisible(wait);
  // A good one after all of them comes and goes by itself, and takes none along.
  const half = closeHalf(page, market);
  expect(await review(half)).toMatchObject({ sends: true });
  await send(half);
  const good = page.locator('.sentGood .sentOne[data-sent="accepted"]');
  await expect(good.filter({ hasText: /^Closed [\d.]+ BTC/ })).toHaveCount(1, wait);
  await expect(good).toHaveCount(0, wait);
  for (const one of [wrong.filter({ hasText: 'declined' }), bare, part]) await expect(one).toBeVisible();
  await picture('what went wrong');
  await page.setViewportSize({ width: 5120, height: 1440 });
  await picture('what went wrong, on the widest screen');
  await page.setViewportSize({ width: 1710, height: 980 });
  await testVenueMinuteHasRoom(STEP_WEIGHT);
  await page.reload();
  await expectFront(page, 'next');
  for (const one of [wrong.filter({ hasText: 'declined' }), part]) await expect(one, 'nobody has seen it yet').toBeVisible(wait);
  await expect(page.getByText('Your ETH has no stop loss')).toBeVisible(wait);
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
  await testVenueMinuteHasRoom(STEP_WEIGHT);
  await coin(page);
  const asked = new Set();
  const order = async (worth, { first = false, stop = '57000', name = 'Bitcoin', b = 'BTC' } = {}) => {
    const long = button(page, 'Long');
    const more = button(page, 'More');
    await expect(long.or(more).first()).toBeVisible(wait);
    if (!(await long.isVisible())) await more.tap();
    await long.tap();
    const sheet = page.getByRole('dialog', { name: `Long ${name}`, exact: true });
    await sheet.getByRole('textbox', { name: /^Worth/ }).fill(worth);
    await sheet.getByRole('textbox', { name: 'Stop loss, a price' }).fill(stop);
    await openReview(sheet, button(page, 'Review'), asked, browserWallet);
    // The very first one is said in plainer words.
    const verb = first ? '(buy|long)' : 'long';
    const hold = button(page, new RegExp(`^Hold to ${verb} ${b}$`, 'i'));
    await allow(page.getByRole('dialog', { name: new RegExp(`^${verb} ${b}$`, 'i') }), hold, asked, browserWallet);
    await hold.click({ delay: 1200 });
    await expect(hold, 'the review has left').toHaveCount(0, wait);
    if (!first) return;
    // The review goes before the receipt is there, and until then the last page to close is another one.
    const receipt = page.locator('[role="dialog"][data-page="done"]');
    await button(receipt, 'Close this page').tap(wait);
    await expect(receipt, 'the first receipt is closed').toHaveCount(0, wait);
  };
  await order('600', { first: true });
  await testVenueMinuteHasRoom(TEN_ORDERS);
  const before = await entries(owner);
  for (let i = 0; i < 10; i++) await order('600');
  await expect.poll(() => entries(owner), wait).toBe(before + 10);
  await expect(page.locator('.p-sent[data-sent="accepted"]')).toHaveCount(1);
  await testVenueMinuteHasRoom(STEP_WEIGHT);
  const wrong = page.locator('.p-sent[role="alert"]');
  await meanwhile(page, ...halted, () => order('600'));
  await order('540000');
  await testVenueMinuteHasRoom(STEP_WEIGHT);
  await button(page, 'Close this page').last().tap();
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Ethereum|ETH)\b/).tap(wait);
  await meanwhile(page, ...stopGone(owner, privateKey), () => order('600', { stop: other.stop, name: 'Ethereum', b: 'ETH' }));
  const all = [/declined/, /ETH has no stop loss/, /^Bought [\d.]+ of [\d.]+ BTC/].map((words) => wrong.filter({ hasText: words }));
  for (const one of all) await expect(one).toBeVisible(wait);
  // Also in the room behind the coin.
  await button(page, 'Close this page').last().tap();
  await expect(page.getByRole('dialog')).toHaveCount(0, wait);
  for (const one of all) await expect(one).toBeVisible();
  await info.attach('what went wrong on the phone', { body: await page.screenshot(), contentType: 'image/png' });
  await context.close();
});
