import { openDesk, routeDeskSettings, routeOwnerSignedReview, useDemoNode, venueAsks } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { shot } from '../testing/link-desk.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const MARKET = 'BTC-PERP';
const SIZE = '0.01';
const BEST = demoAnswer(`http://demo/api/v1/venue/best-prices?symbol=${MARKET}`, 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
const HELD = demoAnswer('http://demo/api/v1/venue/positions?owner=0x', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value.find(
  (p) => p.symbol === MARKET,
);
const OTHERS_HELD = demoAnswer('http://demo/api/v1/venue/positions?owner=0x', 'GET', null, {
  signedIn: true,
  now: DEMO_NOW,
}).json.value.filter((p) => p.symbol !== MARKET);
const FULL_HOLD_MS = 1_000;
const EARLY_MS = 300;

async function open(page, more = async () => {}, [width, height] = [1440, 900]) {
  const asked = venueAsks(page);
  await openDesk(page, width, height, async () => {
    await routeOwnerSignedReview(page);
    await more();
  });
  const ticket = page.getByTestId('perps-ticket');
  const size = ticket.getByRole('textbox', { name: /^Size/ });
  const flatten = page.getByTestId('venue-flatten').getByRole('button', { name: 'Flatten everything', exact: true });
  await expect(size).toBeVisible();
  await expect(flatten).toBeVisible();
  return { asked, ticket, size, flatten };
}

async function stopTime(page) {
  await page.clock.install({ time: DEMO_NOW });
  await page.clock.pauseAt(DEMO_NOW + 1_000);
}
const holdFor = (page, ms) => page.clock.runFor(ms);

const leaveFields = (page) => page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());

test('desk at 1440x900: B, S, Shift+B and Shift+S open the review of a market or limit order at the right price, and send nothing', async ({
  page,
}) => {
  const { asked, size } = await open(page);
  await size.fill(SIZE);
  const review = page.locator('dialog:modal');
  const presses = [
    { press: 'b', side: 'buy', type: 'market', confirm: 'Add to long' },
    { press: 's', side: 'sell', type: 'market', confirm: 'Make long smaller' },
    { press: 'Shift+B', side: 'buy', type: 'limit', price: BEST.ask, confirm: 'Add to long' },
    { press: 'Shift+S', side: 'sell', type: 'limit', price: BEST.bid, confirm: 'Make long smaller' },
  ];
  for (const [i, { press, side, type, price, confirm }] of presses.entries()) {
    await leaveFields(page);
    await page.keyboard.press(press);
    await expect(review, `${press} opens one review`).toHaveCount(1);
    await expect(review.getByRole('button', { name: confirm, exact: true }), `${press}: the review confirms ${confirm}`).toBeVisible();
    await expect.poll(() => asked.previews.length, `${press} asks for one preview`).toBe(i + 1);
    expect(asked.previews[i], `${press}: the review is of a ${type} ${side}`).toMatchObject({
      kind: 'place_order',
      symbol: MARKET,
      side,
      type,
      amount: SIZE,
      ...(price ? { price } : {}),
    });
    if (price) {
      await review.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(
        page.getByTestId('perps-ticket').getByRole('textbox', { name: 'Price', exact: true }),
        `${press} fills the price`,
      ).toHaveValue(price);
    } else await page.keyboard.press('Escape');
    await expect(review, `${press}: the review closes again`).toHaveCount(0);
    expect(asked.sent, `${press} sends no order`).toEqual([]);
  }
});

test('desk at 1440x900: Shift+Q puts the cursor in the size field and fills nothing', async ({ page }) => {
  const { asked, size } = await open(page);
  await leaveFields(page);
  await expect(size).not.toBeFocused();
  await page.keyboard.press('Shift+Q');
  await expect(size).toBeFocused();
  await expect(size).toHaveValue('');
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  expect(asked.previews).toEqual([]);
  expect(asked.sent).toEqual([]);
});

const KEYS = ['b', 's', 'Shift+B', 'Shift+S', 'Shift+Q'];

test('desk at 1440x900: the trading keys typed in the size field do nothing', async ({ page }) => {
  const { asked, size, flatten } = await open(page);
  await size.fill(SIZE);
  await size.focus();
  await stopTime(page);
  for (const press of KEYS) await page.keyboard.press(press);
  await page.keyboard.down('f');
  await expect(flatten, 'F typed in a field starts no hold').not.toHaveAttribute('data-holding');
  await holdFor(page, FULL_HOLD_MS);
  await page.keyboard.up('f');
  await expect(size).toBeFocused();
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  await expect(page.getByTestId('venue-flatten-legs')).toHaveCount(0);
  expect(asked.previews, 'typed in a field, no key opens a review').toEqual([]);
  expect(asked.sent, 'nothing is sent').toEqual([]);
});

test('desk at 1440x900: the trading keys with the review open do nothing', async ({ page }) => {
  const { asked, size, flatten } = await open(page);
  const review = page.locator('dialog:modal');
  await size.fill(SIZE);
  await leaveFields(page);
  await page.keyboard.press('b');
  await expect(review.getByRole('button', { name: 'Add to long', exact: true })).toBeVisible();
  await expect.poll(() => asked.previews.length).toBe(1);
  await stopTime(page);
  for (const press of KEYS) await page.keyboard.press(press);
  await page.keyboard.down('f');
  await expect(flatten, 'F with the review open starts no hold').not.toHaveAttribute('data-holding');
  await holdFor(page, FULL_HOLD_MS);
  await page.keyboard.up('f');
  await expect(review).toHaveCount(1);
  await expect(review.getByRole('button', { name: 'Add to long', exact: true })).toBeVisible();
  await expect(page.getByTestId('venue-flatten-legs')).toHaveCount(0);
  expect(asked.previews.length, 'with the review open, no key opens another').toBe(1);
  expect(asked.sent, 'nothing is sent').toEqual([]);
});

test('desk at 1440x900: F let go before the hold ends sends nothing', async ({ page }) => {
  const { asked, flatten } = await open(page);
  await leaveFields(page);
  await stopTime(page);
  await page.keyboard.down('f');
  await expect(flatten, 'F starts the Flatten hold').toHaveAttribute('data-holding', 'true');
  await holdFor(page, EARLY_MS);
  await page.keyboard.up('f');
  await expect(flatten, 'letting go of F ends it').not.toHaveAttribute('data-holding');
  await holdFor(page, FULL_HOLD_MS);
  await expect(page.getByTestId('venue-flatten-review')).toHaveCount(0);
  await expect(page.getByTestId('venue-flatten-legs')).toHaveCount(0);
  expect(asked.sent).toEqual([]);
});

test('desk at 1440x900: F held for the whole hold opens a review that sends nothing, and confirming it sends the flatten once, for the desk’s market alone', async ({
  page,
}) => {
  expect(HELD, `the demo world holds a position on ${MARKET}`).toBeTruthy();
  expect(OTHERS_HELD.length, 'the demo world holds a position on another market too').toBeGreaterThan(0);
  const { asked, flatten } = await open(page);
  await leaveFields(page);
  await stopTime(page);
  await page.keyboard.down('f');
  await expect(flatten).toHaveAttribute('data-holding', 'true');
  await holdFor(page, FULL_HOLD_MS);
  const review = page.getByTestId('venue-flatten-review');
  await expect(review.locator(`[data-review-close="${MARKET}"]`), 'the hold opens the review').toBeVisible();
  await expect(review.locator('[data-review-close]')).toHaveCount(1);
  await page.keyboard.up('f');
  await holdFor(page, FULL_HOLD_MS);
  expect(asked.sent, 'the review sends nothing').toEqual([]);
  await review.getByRole('button', { name: 'Confirm flatten', exact: true }).click();
  await expect(page.getByTestId('venue-flatten-verdict'), 'the flatten runs and settles').toBeVisible();
  await holdFor(page, FULL_HOLD_MS);

  const prepared = asked.sent.filter((s) => s.path.endsWith('/prepare')).map((s) => s.body.intent);
  const closes = prepared.filter((i) => i.kind === 'place_order');
  expect(closes, `one close, of the ${MARKET} position, sent once`).toHaveLength(1);
  expect(closes[0]).toMatchObject({
    symbol: MARKET,
    side: HELD.side === 'long' ? 'sell' : 'buy',
    type: 'market',
    amount: HELD.size,
    timeInForce: 'IOC',
    reduceOnly: true,
  });
  const symbolsOf = (intent) => (intent.symbol ? [intent.symbol] : (intent.orders ?? []).map((o) => o.symbol));
  expect(new Set(prepared.flatMap(symbolsOf)), `every order or cancel sent is on ${MARKET}`).toEqual(new Set([MARKET]));
  const keys = prepared.map((i) => i.clientOrderKey ?? JSON.stringify(i.orders));
  expect(new Set(keys).size, 'no order or cancel is sent twice').toBe(keys.length);
  const legs = page.getByTestId('venue-flatten-legs').getByRole('listitem');
  expect(await legs.evaluateAll((items) => items.filter((li) => li.dataset.leg === 'close').map((li) => li.dataset.symbol))).toEqual([
    MARKET,
  ]);
  for (const symbol of await legs.evaluateAll((items) => items.map((li) => li.dataset.symbol)))
    expect(symbol, 'every line of the flatten is the desk’s market').toBe(MARKET);
});

const plain = (code) => ({ code, shift: false, alt: false });
const MINE = { keys: { bound: { closePosition: plain('KeyX'), cancelOrders: plain('KeyC') } } };
const RESTING = demoAnswer('http://demo/api/v1/venue/orders/open?owner=0x', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;

for (const size of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: a key set to close or cancel acting on another market than the chart in hand, or sending without its review; a render test has no focus to move between panels.
  test(`desk at ${size.join('x')}: keys set to close the position and to cancel the orders open their review for the market in hand, and send nothing`, async ({
    page,
  }) => {
    const { asked } = await open(page, () => routeDeskSettings(page, 'trade.desk.settings', MINE), size);
    const review = page.locator('dialog:modal');
    await leaveFields(page);
    await page.keyboard.press('x');
    await expect(review.getByTestId('venue-close-review').locator('[data-line="close-size"]')).toContainText(HELD.size);
    await expect(review).toHaveCount(1);
    await page.keyboard.press('c');
    await expect(review, 'the cancel key opens nothing over a review').toHaveCount(1);
    await shot(page, `key-closes-${size[0]}`);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);

    await page.keyboard.press('c');
    const named = review.getByTestId('venue-cancel-asked').getByRole('listitem');
    await expect(named).toHaveCount(RESTING.filter((one) => one.symbol === MARKET).length);
    await shot(page, `key-cancels-${size[0]}`);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);

    await page.getByTestId('venue-positions').locator('tbody tr[data-symbol="ETH-PERP"] [data-cell="mark"]').first().click();
    await expect(page.getByTestId('perps-chart').locator('input.chart-symbol')).toHaveValue('ETH-PERP');
    await leaveFields(page);
    await page.keyboard.press('c');
    await expect(named).toHaveCount(RESTING.filter((one) => one.symbol === 'ETH-PERP').length);
    await expect(named.first()).toContainText('ETH');
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    expect(asked.sent, 'no order, close or cancel was sent').toEqual([]);

    await page.keyboard.press('Control+/');
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await shortcuts.getByRole('tab', { name: 'Trading', exact: true }).click();
    await expect(shortcuts.getByTestId('perps-shortcuts-key-closePosition').locator('kbd')).toHaveText(['X']);
    await expect(shortcuts.getByTestId('perps-shortcuts-key-cancelOrders').locator('kbd')).toHaveText(['C']);
    await shot(page, `keys-listed-${size[0]}`);
  });
