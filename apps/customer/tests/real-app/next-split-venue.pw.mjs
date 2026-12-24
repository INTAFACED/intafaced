// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { expectFront, numbersIn, openToTrade } from './next-front.mjs';
const run = nextVenue('split');
const wait = { timeout: 30000 };
const symbol = 'ETH-PERP';
const fee = (f) => toUnits(f.venueFee) + toUnits(f.builderFee);
function cash(value) {
  const cents = ((value < 0n ? -value : value) + toUnits('0.005')) / toUnits('0.01');
  return (value < 0n ? '−' : '+') + '$' + cents / 100n + '.' + String(cents % 100n).padStart(2, '0');
}
// Catches one reversing fill charged in full on both trades, or assigned to just one of them.
test('J-portfolio-18 #5 and #8 one reversal across pages, five fills and three closed trades', async ({ page }) => {
  test.setTimeout(210000);
  page.setDefaultTimeout(30000);
  const { owner, privateKey } = await wallet(symbol);
  const venue = await venueNow();
  const key = privateKeyToAccount(privateKey);
  const read = async (path, params) => (await venueRecord(owner, path, params)).value;
  const fills = () => read('/fills', { since: new Date(0).toISOString() });
  // Set up the history at the TEST exchange. Reversing in the desk itself would be two separate orders.
  async function fill(side, amount, reduceOnly = false) {
    const previous = new Set((await fills()).map((f) => f.fillId));
    const sent = await signedOnVenue(venue, key, {
      kind: 'place_order',
      symbol,
      side,
      type: 'limit',
      amount,
      price: side === 'buy' ? '3010' : '2990',
      timeInForce: 'IOC',
      reduceOnly,
      clientOrderKey: 'order:' + owner + ':turn:' + side + ':' + previous.size,
      builderFee: null,
    });
    expect(sent.order.status).toBe('filled');
    const fresh = (await fills()).filter((f) => !previous.has(f.fillId));
    expect(fresh).toHaveLength(1);
    expect(toUnits(fresh[0].amount)).toBe(toUnits(amount));
    return fresh[0];
  }
  const entered = await fill('buy', '0.1');
  const flip = await fill('sell', '0.4');
  const [short] = await read('/positions');
  expect(short.side).toBe('short');
  expect(toUnits(short.size)).toBe(toUnits('0.3'));
  const closed = await fill('buy', '0.3', true);
  expect(await read('/positions')).toEqual([]);
  expect(fee(flip)).toBeGreaterThan(0n);
  const part = (fee(flip) * toUnits(entered.amount)) / toUnits(flip.amount);
  const long = toUnits(flip.realisedPnl) - fee(entered) - part;
  const turned = toUnits(closed.realisedPnl) - fee(closed) - (fee(flip) - part);
  expect(cash(long)).not.toBe(cash(turned));
  // J-portfolio-18 #8. Three closes across five fills. The flip is the last fill on the first page.
  const bought = await fill('buy', '0.2');
  const soldAll = await fill('sell', '0.2', true);
  expect(await read('/positions')).toEqual([]);
  const third = toUnits(soldAll.realisedPnl) - fee(bought) - fee(soldAll);
  expect(new Set([cash(long), cash(turned), cash(third)]).size).toBe(3);
  const pageSize = async (fillsPage) => {
    const response = await testVenue('/test/account-switches', { owner: owner.toLowerCase(), fillsPage });
    expect(response.status).toBe(200);
    expect(response.body.fillsPage).toBe(fillsPage);
  };
  const original = await fills();
  expect(original).toHaveLength(5);
  try {
    await pageSize(2);
    const first = await venueRecord(owner, '/fills', { since: new Date(0).toISOString() });
    expect(first.more).toBe(true);
    expect(first.value).toHaveLength(2);
    expect(first.value[1].fillId === flip.fillId).toBe(true);
    expect(first.value[0].fillId === entered.fillId).toBe(true);
    await openToTrade(page, run.read().listed, privateKey);
    await page.goto('/money/activity');
    await expectFront(page, 'next');
    const list = page.getByRole('region', { name: 'What happened', exact: true });
    await list.getByRole('tab', { name: 'Trades', exact: true }).click();
    const results = list.getByRole('button').filter({ hasText: 'ETH' });
    const sold = async (net, size, effect) => {
      const row = results.filter({ hasText: cash(net) });
      await expect(row).toHaveCount(1, wait);
      await row.click();
      const at = page
        .getByText(/^Sold/)
        .filter({ hasText: size + ' at ' })
        .locator('..');
      await expect(at).toContainText(size + ' at ', wait);
      await expect(at).toContainText(cash(effect), wait);
      const when = await at.locator('em').innerText();
      await row.click();
      return when;
    };
    const end = await sold(long, '0.1', toUnits(flip.realisedPnl) - part);
    const start = await sold(turned, '0.3', -(fee(flip) - part));
    expect(end).toMatch(/\d+:\d\d/);
    expect(start).toBe(end);
    await sold(third, '0.2', toUnits(soldAll.realisedPnl) - fee(soldAll));
    // Activity lists executions, including the two buys that only opened positions. The trading summary counts round trips.
    await expect(results).toHaveCount(original.length, wait);
    for (const hit of original) {
      const verb = hit.side === 'sell' ? 'sold' : 'bought';
      const row = results.filter({ hasText: verb }).filter({ hasText: hit.amount + ' at ' });
      await expect(row).toHaveCount(1, wait);
      await expect.poll(async () => toUnits(numbersIn((await row.innerText()).split(' at ')[1])[0]), wait).toBe(toUnits(hit.price));
    }
    const closedTrades = page
      .getByRole('region', { name: 'What trading made', exact: true })
      .getByRole('button', { name: /^ETH (long|short)/ });
    await expect(closedTrades).toHaveCount(3, wait);
    for (const [side, net] of [
      ['long', long],
      ['short', turned],
      ['long', third],
    ]) {
      await expect(
        page.getByRole('region', { name: 'What trading made', exact: true }).getByRole('button', { name: 'ETH ' + side + ' ' + cash(net) }),
      ).toHaveCount(1, wait);
    }
  } finally {
    await pageSize(null);
  }
  expect(await fills()).toEqual(original);
});
