// World: book, restart
import { test, expect } from './journey.mjs';
import { randomBytes } from 'node:crypto';
import { nextVenue, wallet } from './next-venue.mjs';
import { api, toUnits } from './stack.mjs';
import { venueRecord, venueInfo, testDeposit, otherTraderKey, otherTraderRun, testVenue } from './venue.mjs';
import { asksFor, expectFront, openReceipt, openToTrade, windowsAway, numbersIn } from './next-front.mjs';

const run = nextVenue('coin-stop');
const wait = { timeout: 30_000 };
const symbol = 'BTC-USDC';
const amount = '0.01';

// Catches leaving a second stop behind when a coin's stop moves, or reserving the same coins a second time.
test('J-cex-spot-08 #3 move just the stop on owned bitcoin and cancel it without placing a futures order', async ({ page }) => {
  test.setTimeout(250_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'BTC', amount, chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  // A mark or quote alone cannot arm a stop judged on the last trade.
  const participant = 'stop-market-' + randomBytes(6).toString('hex');
  const buyer = otherTraderKey(participant).address.toLowerCase();
  expect(await testDeposit(buyer, 'USDC', '2000', chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  const price = (await testVenue('/book', { symbol, depth: 1 })).body.value.asks[0].price;
  const print = await otherTraderRun(participant, {
    kind: 'place_order',
    symbol,
    side: 'buy',
    type: 'limit',
    price,
    amount: '0.001',
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:' + buyer + ':' + participant,
    builderFee: null,
  });
  expect(print).toMatchObject({ accepted: true, order: { status: 'filled' } });
  const client = await api(who);
  const stops = async () => {
    const reply = await client.get('/api/v1/venue/spot-orders?owner=' + owner);
    expect(reply.status).toBe(200);
    return reply.body.orders.filter((o) => o.symbol === symbol);
  };
  const read = async (path) => (await venueRecord(owner, path)).value;
  const initial = await read('/balances');
  expect(toUnits(initial.find((b) => b.asset === 'BTC').free)).toBe(toUnits(amount));
  await openToTrade(page, who, privateKey);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const visit = async () => {
    await page.goto('/trade');
    await expectFront(page, 'next');
    await page.getByRole('tab', { name: 'Markets', exact: true }).click(wait);
    await page
      .getByRole('listbox', { name: 'Markets' })
      .getByRole('option', { name: /\bBTC\b/ })
      .click(wait);
  };
  const arm = async (price, previous) => {
    await visit();
    const stop = button(/^Stop loss\b/);
    await expect(stop).toBeVisible(wait);
    if (previous) await expect(stop).toContainText('54,000', wait);
    await stop.click();
    const at = page.getByRole('textbox', { name: /^Sell if it falls to/ });
    await at.fill('65000');
    await expect(page.getByText(/has to be below the current price/)).toBeVisible(wait);
    await expect(button(/^Review\b/)).toBeDisabled();
    await at.fill(price);
    const allow = page.getByRole('button', { name: asksFor('Allow stops') });
    // Our service sets this stop, so the first one asks for that, in the form and once.
    if (!previous) await allow.click(wait);
    await button(/^Review\b/).click();
    await expect(allow).toHaveCount(0);
    const hold = button(/^Hold to set stop loss/i);
    await expect(hold).toBeEnabled(wait);
    const words = page.getByText(/INTAFACED watches the price/);
    await expect(words).toBeVisible(wait);
    const amounts = numbersIn(await words.innerText()).map(toUnits);
    for (const x of [price, amount]) expect(amounts).toContain(toUnits(x));
    expect(await stops()).toEqual(previous ? [previous] : []);
    await hold.click({ delay: 1200 });
    await expect(page.getByRole('heading', { name: 'Stop loss placed' })).toBeVisible(wait);
    await expect.poll(async () => (await stops()).map((o) => o.triggerPrice), wait).toEqual([price]);
    const [one] = await stops();
    expect(one).toMatchObject({ side: 'sell', kind: 'stop_market', triggerSource: 'last', status: 'armed', restsOn: 'engine' });
    expect(toUnits(one.quantity)).toBe(toUnits(amount));
    expect(toUnits(one.referencePrice)).toBeGreaterThan(toUnits(price));
    expect(await read('/open-orders')).toEqual([]);
    expect(await read('/balances')).toEqual(initial);
    return one;
  };
  const first = await arm('54000', null);
  const changed = await arm('55000', first);
  expect(changed.id).toBe(first.id);
  await visit();
  await expect(button(/^Stop loss\b/)).toContainText('55,000', wait);
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  await windowsAway(page);
  await page.keyboard.press('Control+k');
  const box = page.getByRole('dialog', { name: 'Search and do anything' });
  await box.getByRole('combobox').fill('btc stop none');
  const choice = box.getByRole('option', { name: 'Protect BTC coin no stop', exact: true });
  await expect(choice).toBeVisible(wait);
  await box.getByRole('combobox').press('Enter');
  // If approvals finished while search was open it asks the person to look again.
  const changedChoice = box.getByRole('status').filter({ hasText: 'This just changed.' });
  await expect(changedChoice.or(page.getByRole('button', { name: /^Remove BTC stop/ }))).toBeVisible(wait);
  if (await changedChoice.isVisible()) {
    await expect(choice).toBeVisible(wait);
    expect((await stops())[0].id).toBe(first.id);
    // The command guard ignores new presses for 600 ms after the terms change.
    await box.getByRole('button', { name: 'Review', exact: true }).click({ delay: 750 });
  }
  const confirm = button(/^Remove BTC stop/);
  await expect(confirm).toBeEnabled(wait);
  expect((await stops())[0].id).toBe(first.id);
  await expect(page.getByRole('dialog', { name: 'Review · Remove BTC stop' })).toContainText('Remove the stop loss at 55,000');
  await confirm.dblclick();
  const receipt = page.getByRole('dialog', { name: 'Receipt' });
  await expect.poll(async () => (await openReceipt(page), receipt.count()), wait).toBe(1);
  await expect(receipt.getByRole('heading', { name: 'Stop removal accepted' })).toBeVisible(wait);
  await expect(receipt).not.toContainText('Unconfirmed');
  await expect.poll(async () => (await stops()).map((o) => o.status), wait).toEqual(['cancelled']);
  expect(await read('/balances')).toEqual(initial);
  expect(await read('/order-history')).toEqual([]);
  expect(await read('/positions')).toEqual([]);
});
