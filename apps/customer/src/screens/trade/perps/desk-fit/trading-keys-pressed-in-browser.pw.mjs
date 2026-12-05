import { openDesk, routeOwnerSignedReview, useDemoNode, venueAsks } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// The desk's trading keys pressed as a person presses them, in a real browser, where component tests with simulated
// events cannot see them fail: B and S open a market order's review, Shift+B and Shift+S
// a limit order's at the ask and the bid, Shift+Q puts the cursor in the size field, and F held for the Flatten hold's
// 0.65 s sends the flatten once. None of the review keys sends an order; F let go early sends nothing; typed in a field
// or with a dialog open, the keys do nothing. Controls are found by their names: the desk's layout still moves.

/** The market the desk opens on, with no panel pointed at: the one every key acts on here. */
const MARKET = 'BTC-PERP';
/** The TEST size typed before each review key, in the ticket's own field. */
const SIZE = '0.01';
/** The demo world's best bid and ask on the desk's market, which the limit keys price at. */
const BEST = demoAnswer(`http://demo/api/v1/venue/best-prices?symbol=${MARKET}`, 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
/** The demo world's position on the desk's market, which the flatten closes. */
const HELD = demoAnswer('http://demo/api/v1/venue/positions?owner=0x', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value.find(
  (p) => p.symbol === MARKET,
);
/** Longer than the Flatten hold (0.65 s, VenueFlatten.tsx), and the early let-go well short of it. */
const FULL_HOLD_MS = 1_000;
const EARLY_MS = 300;

async function open(page, more = async () => {}) {
  const asked = venueAsks(page);
  await openDesk(page, 1440, 900, async () => {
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

/**
 * The page's timers from here on run only as the test moves its clock: the Flatten hold is a 0.65 s timer in the page, so
 * each hold below runs out, or not, at the exact time named.
 */
async function stopTime(page) {
  await page.clock.install({ time: DEMO_NOW });
  await page.clock.pauseAt(DEMO_NOW + 1_000);
}
/** The page's clock moved on by `ms`, firing every timer due in that time. */
const holdFor = (page, ms) => page.clock.runFor(ms);

/** Focus back on the page itself, out of every field and control, as a click on empty space leaves it. */
const leaveFields = (page) => page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());

test('desk at 1440x900: B, S, Shift+B and Shift+S open the review of a market or limit order at the right price, and send nothing', async ({
  page,
}) => {
  const { asked, size } = await open(page);
  await size.fill(SIZE);
  const review = page.locator('dialog:modal');
  const presses = [
    { press: 'b', side: 'buy', type: 'market', confirm: 'Open long' },
    { press: 's', side: 'sell', type: 'market', confirm: 'Open short' },
    { press: 'Shift+B', side: 'buy', type: 'limit', price: BEST.ask, confirm: 'Open long' },
    { press: 'Shift+S', side: 'sell', type: 'limit', price: BEST.bid, confirm: 'Open short' },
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
  await expect(review.getByRole('button', { name: 'Open long', exact: true })).toBeVisible();
  await expect.poll(() => asked.previews.length).toBe(1);
  await stopTime(page);
  for (const press of KEYS) await page.keyboard.press(press);
  await page.keyboard.down('f');
  await expect(flatten, 'F with the review open starts no hold').not.toHaveAttribute('data-holding');
  await holdFor(page, FULL_HOLD_MS);
  await page.keyboard.up('f');
  await expect(review).toHaveCount(1);
  await expect(review.getByRole('button', { name: 'Open long', exact: true })).toBeVisible();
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
  await expect(page.getByTestId('venue-flatten-legs')).toHaveCount(0);
  expect(asked.sent).toEqual([]);
});

// TEST: the account holds its position and open orders on the desk's market alone, so the flatten has one market to
// close whichever panel F belongs to; which panel's market F acts on is the desk's render tests' to prove.
async function holdOnlyTheDeskMarket(page) {
  await page.route(/\/api\/v1\/venue\/(positions|orders\/open)(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, value: answer.json.value.filter((x) => x.symbol === MARKET) } });
  });
}

test('desk at 1440x900: F held for the whole hold sends the flatten once, for the desk’s market', async ({ page }) => {
  expect(HELD, `the demo world holds a position on ${MARKET}`).toBeTruthy();
  const { asked, flatten } = await open(page, () => holdOnlyTheDeskMarket(page));
  await leaveFields(page);
  await stopTime(page);
  await page.keyboard.down('f');
  await expect(flatten).toHaveAttribute('data-holding', 'true');
  await holdFor(page, FULL_HOLD_MS);
  await page.keyboard.up('f');
  await expect(page.getByTestId('venue-flatten-verdict'), 'the flatten runs and settles').toBeVisible();
  // Nothing more is sent after it settles: one hold, one flatten.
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
