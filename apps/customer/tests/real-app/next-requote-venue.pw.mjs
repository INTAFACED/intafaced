// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, venueInfo, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { doorCalls } from './venue-door.mjs';
import { expectFront, openToTrade } from './next-front.mjs';

const run = nextVenue('requote');
const wait = { timeout: 30000 };
const symbol = 'BTC-USDC';
const button = (where, name) => where.getByRole('button', { name, exact: true });
// Catches a waiting bid and an immediate fill sharing a confirmation when they cost different amounts.
test('J-cex-spot-02 #7 read the new terms and confirm again when a seller arrives during review', async ({ page }) => {
  test.setTimeout(240000);
  page.setDefaultTimeout(30000);
  const { owner, privateKey } = await wallet('BTC-PERP');
  const seller = 'review-' + randomBytes(6).toString('hex');
  const trader = otherTraderKey(seller).address.toLowerCase();
  const { chainId } = await venueInfo();
  const price = '60000',
    amount = '0.01';
  expect(await testDeposit(trader, 'BTC', amount, chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  const read = async (path, params) => (await venueRecord(owner, path, params)).value;
  const book = async () => (await testVenue('/book', { symbol, depth: 5 })).body.value;
  await openToTrade(page, run.read().listed, privateKey);
  await page.goto('/trade');
  await expectFront(page, 'next');
  await page.getByRole('tab', { name: 'Markets', exact: true }).click();
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click();
  await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
  await page.getByRole('tab', { name: 'At a price', exact: true }).click();
  await page.getByRole('textbox', { name: /^At or below/ }).fill(price);
  await page.getByRole('textbox', { name: /^You pay/ }).fill('600');
  const first = await book();
  expect(toUnits(first.bids[0].price)).toBeLessThan(toUnits(price));
  expect(toUnits(first.asks[0].price)).toBeGreaterThan(toUnits(price));
  const access = doorCalls(page);
  const hold = button(page, /^Hold to buy .*BTC/i);
  // The network fee on a different form is not the fee in this order's review.
  const review = page.locator('.form.review').filter({ has: hold });
  const fee = review.getByText('Fee', { exact: true }).locator('..').locator('b');
  const size = review.getByText('Size', { exact: true }).locator('..').locator('b');
  const allow = button(page, /^Allow trading\b/);
  await expect(allow).toBeEnabled(wait);
  await allow.click();
  await expect(allow).toBeHidden(wait);
  const check = button(page, /^Review\b/);
  await expect(check).toBeEnabled(wait);
  // Allow trading has its own signed submission. No order may have been prepared while granting it.
  expect(access.of('prepare').filter((x) => x.body.intent.kind === 'place_order')).toHaveLength(0);
  expect(await read('/order-history')).toEqual([]);
  const calls = doorCalls(page);
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(hold).toBeEnabled(wait);
  await expect(size).toHaveText('0.01 BTC', wait);
  const maker = await fee.innerText();
  const original = await read('/balances');
  const key = 'order:' + trader + ':' + seller + ':ask';
  const ask = await otherTraderRun(seller, {
    kind: 'place_order',
    symbol,
    side: 'sell',
    type: 'limit',
    amount,
    price,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  });
  expect(ask).toMatchObject({ accepted: true, order: { status: 'open' } });
  try {
    expect(toUnits((await book()).asks[0].price)).toBe(toUnits(price));
    await hold.click({ delay: 1200 });
    await expect(page.getByText(/The terms changed/).first()).toBeVisible(wait);
    expect(calls.of('prepare').length + calls.of('submit').length).toBe(0);
    expect(await read('/order-history')).toEqual([]);
    expect(await read('/balances')).toEqual(original);
    const again = calls.of('preview').filter((c) => c.body.intent.kind === 'place_order');
    expect(again.length).toBeGreaterThanOrEqual(2);
    expect(again.at(-1).body.intent.clientOrderKey === again[0].body.intent.clientOrderKey).toBe(true);
    await button(page, /^Review it again\b/).click();
    await expect(hold).toBeEnabled(wait);
    await expect(size).toHaveText('0.01 BTC', wait);
    await expect(fee).not.toHaveText(maker, wait);
    const taker = await fee.innerText();
    expect(calls.of('prepare').length + calls.of('submit').length).toBe(0);
    await hold.click({ delay: 1200 });
    const fills = () => read('/fills', { since: new Date(0).toISOString() });
    await expect.poll(fills, wait).toHaveLength(1);
    const [fill] = await fills();
    expect(fill).toMatchObject({ symbol, side: 'buy', feeAsset: 'BTC' });
    expect(toUnits(fill.amount)).toBe(toUnits(amount));
    expect(toUnits(fill.price)).toBe(toUnits(price));
    const cent = toUnits('0.01');
    const cents = (toUnits(fill.venueFee) * 60000n + cent - 1n) / cent;
    expect(taker).toBe('$' + cents / 100n + '.' + String(cents % 100n).padStart(2, '0'));
    expect(calls.of('prepare').length).toBe(1);
    expect(calls.of('submit').length).toBe(1);
    expect(await read('/open-orders')).toEqual([]);
  } finally {
    const open = (await venueRecord(trader, '/open-orders')).value;
    if (open.length) await otherTraderRun(seller, { kind: 'cancel_order', symbol, clientOrderKey: key });
  }
});
