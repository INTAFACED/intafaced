// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import {
  openVenueDesk,
  otherTraderKey,
  otherTraderRun,
  otherTraderSecret,
  sameDecimal,
  testDeposit,
  testVenue,
  venueForThisFile,
  venueInfo,
} from './venue.mjs';

// intafaced#16803: a person shares an open position, and another signed-in person opens the link, sees the trade as the
// venue records it and what it costs them, and comes to the desk's own order review with nothing sent. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const RISK = '25';

venueForThisFile(test);

const set = async (path, price) => {
  const answer = await testVenue(path, { symbol: SYMBOL, price });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const priceIs = async (price) => {
  await set('/test/set-mark', price);
  await set('/test/ladder-mid', price);
};
test.beforeAll(() => priceIs('3000'));
test.afterAll(() => priceIs('3000').catch(() => undefined));

/** A TEST trader with TEST money and a leverage on the venue, by the name its key is made from. */
async function readyTrader(name) {
  const owner = otherTraderKey(name).address.toLowerCase();
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'USDC', '5000', `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await otherTraderRun(name, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 100_000, marginMode: 'isolated' });
  return owner;
}

const row = (sheet, name) =>
  sheet
    .locator('[data-slot="key-value-row"]')
    .filter({ has: sheet.page().getByText(name, { exact: true }) })
    .locator('dd');
const number = async (locator) => Number((await locator.innerText()).replace(/,/g, '').match(/\d+(?:\.\d+)?/)[0]);

// Catches: a shared link that shows the link's numbers instead of the venue's, that hands the ticket another size, stop or
// target than the reader saw, or that sends an order the reader never reviewed. No unit test runs both people's desks.
test('a shared trade opens for another person from the venue’s record, sized to what they can lose, and ends at the order review', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(420_000);
  const run = randomBytes(4).toString('hex');
  const [sender, reader] = [`take-my-trade-sender-${run}`, `take-my-trade-reader-${run}`];

  // The sender holds a long with a stop and a target on the venue.
  const owner = await readyTrader(sender);
  const place = (order) =>
    otherTraderRun(sender, {
      kind: 'place_order',
      symbol: SYMBOL,
      amount: '0.5',
      clientOrderKey: `order:${owner}:${randomBytes(4).toString('hex')}`,
      ...order,
    });
  await place({ side: 'buy', type: 'market', price: '3010', timeInForce: 'IOC', reduceOnly: false });
  const exit = { side: 'sell', type: 'market', timeInForce: 'IOC', reduceOnly: true };
  await place({ ...exit, price: '2700', trigger: { price: '2850', source: 'mark', role: 'stop_loss' } });
  await place({ ...exit, price: '3000', trigger: { price: '3300', source: 'mark', role: 'take_profit' } });

  // Two presses: Share on the row, then Copy link.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const from = await signUp(page, 'taker1');
  await verify(page, from);
  await openVenueDesk(page, from, DESK, otherTraderSecret(sender));
  const held = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  const entry = await number(held.locator('[data-cell="entry"]'));
  await held.getByRole('button', { name: /^Share this trade/ }).click();
  const share = page.getByTestId('share-trade');
  await expect(share).toContainText('Whoever opens this link can look up your whole public account');
  const copy = share.getByRole('button', { name: 'Copy link', exact: true });
  await expect(copy).not.toHaveAttribute('aria-disabled', 'true');
  await copy.click();
  await expect(share.getByTestId('share-trade-says')).toHaveText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const [before, code] = link.split('#take=');
  expect(before).toBe(`${new URL(page.url()).origin}/trade/futures`);

  // Another person, on another browser.
  const theirs = await browser.newContext();
  const other = await theirs.newPage();
  other.setDefaultTimeout(30_000);
  await readyTrader(reader);
  const to = await signUp(other, 'taker2');
  await verify(other, to);
  await openVenueDesk(other, to, DESK, otherTraderSecret(reader));
  const submits = [];
  other.on('request', (r) => r.url().endsWith('/api/v1/venue/submit') && submits.push(r.url()));
  const taken = other.getByTestId('taken-trade');

  // The same link with another entry in it.
  const parts = JSON.parse(Buffer.from(code, 'base64url').toString());
  parts[7] = '2990';
  await other.goto(`${before}#take=${Buffer.from(JSON.stringify(parts)).toString('base64url')}`);
  await expect(taken).toContainText('This isn’t the trade on record');
  await expect(taken).not.toContainText('2,990');

  await other.goto('about:blank');
  await other.goto(link);
  const shown = taken.getByTestId('taken-trade-theirs');
  await expect(shown.getByRole('heading')).toHaveText(`Their trade: Long ${SYMBOL}`);
  expect(new URL(other.url()).hash).toBe('');
  expect(await number(row(shown, 'Entry'))).toBe(entry);
  expect(await number(row(shown, 'Stop'))).toBe(2850);
  expect(await number(row(shown, 'Target'))).toBe(3300);

  const mine = taken.getByTestId('taken-trade-mine');
  await mine.getByRole('textbox', { name: /^What can you lose\?/ }).fill(RISK);
  const size = await number(row(mine, 'Size'));
  expect(await number(row(mine, 'Loss at the stop, with fees'))).toBeLessThanOrEqual(Number(RISK));
  expect(size * (entry - 2850)).toBeLessThan(Number(RISK));
  await taken.getByRole('button', { name: 'Review order', exact: true }).click();

  const review = other.getByTestId('venue-review');
  await expect(review).toBeVisible();
  await expect(taken).toHaveCount(0);
  const line = (name) => review.locator(`[data-line="${name}"]`);
  const same = (name, attribute, value) =>
    expect.poll(async () => sameDecimal(await line(name).getAttribute(attribute), value), { message: `the review's ${name}` }).toBe(true);
  await same('order-size', 'data-size', String(size));
  await same('stop_loss', 'data-price', '2850');
  await same('take_profit', 'data-price', '3300');
  expect(submits).toEqual([]);
  await review.getByRole('button', { name: 'Back', exact: true }).click();

  // Once the price has run, the same link offers nothing to press.
  await priceIs('3100');
  await other.goto('about:blank');
  await other.goto(link);
  await expect(taken.getByTestId('taken-trade-late')).toContainText('Too late');
  await expect(taken.getByRole('button', { name: 'Review order', exact: true })).toHaveCount(0);
  await theirs.close();
});
