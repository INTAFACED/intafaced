// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, venueInfo, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { fillTicket, numbersIn, openToTrade } from './next-front.mjs';

const run = nextVenue('tape');
const wait = { timeout: 30_000 };
const symbol = 'ETH-PERP';
const snapshot = async () => (await testVenue('/book', { symbol, depth: 5 })).body.value;

async function book(page, source) {
  const curve = page.getByRole('img', { name: 'Cumulative bids and asks' });
  await expect(curve).toBeVisible(wait);
  const totals = [];
  for (const side of ['Bids', 'Asks']) {
    const levels = source[side.toLowerCase()];
    expect(levels).toHaveLength(5);
    let sum = 0n;
    const rows = levels.map((l) => [toUnits(l.price), toUnits(l.amount), (sum += toUnits(l.amount))]);
    totals.push(rows.map((r) => r[2]));
    const ladder = page.getByLabel(side, { exact: true }).getByRole('button');
    await expect.poll(async () => (await ladder.allInnerTexts()).map((row) => numbersIn(row).map(toUnits)), wait).toEqual(rows);
  }
  // Compare the heights of the plotted steps with cumulative volume as a fraction of the deeper side.
  const deepest = totals.flat().reduce((a, b) => (a > b ? a : b));
  const scale = 10000n;
  const heights = totals.map((side) => side.map((x) => (x * scale + deepest / 2n) / deepest));
  const painted = async () =>
    curve.evaluate((svg) => {
      const paths = Array.from(svg.querySelectorAll('path[stroke]'));
      const lines = paths.map((path) => Array.from(path.getAttribute('d').matchAll(/V([\d.]+)/g), (m) => +m[1]));
      const base = paths[0].getPointAtLength(0).y;
      const height = base - Math.min(...lines.flat());
      return lines.map((line) => line.map((y) => BigInt(Math.round(((base - y) * 10000) / height))));
    });
  await expect.poll(painted, wait).toEqual(heights);
}

// Catches a frozen book, a curve with the wrong side depleted, or the tape counting resting orders as trades.
test('J-charts-desk-14 #2 and #9 the first book, depth curve and trade filter follow the same ETH fills', async ({ page }) => {
  test.setTimeout(240000);
  page.setDefaultTimeout(30000);
  // Keep room for the depth curve under all five levels, and beside the book's name for the Trades tab, which a narrower box folds into its menu.
  await page.setViewportSize({ width: 1720, height: 1524 });
  const { privateKey } = await wallet(symbol);
  const seller = 'tape-' + randomBytes(6).toString('hex');
  const trader = otherTraderKey(seller).address.toLowerCase();
  const { chainId } = await venueInfo();
  expect(await testDeposit(trader, 'USDC', '1000', chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  await otherTraderRun(seller, { kind: 'update_leverage', symbol, leverageBps: 50000, marginMode: 'isolated' });
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { market: symbol, side: 'long', size: '0.1', stop: '2800' });
  const first = await snapshot();
  await book(page, first);
  const trades = page
    .locator('section')
    .filter({ has: page.getByRole('button', { name: 'Large', exact: true }) })
    .last();
  const prints = trades.getByTitle('Set limit', { exact: true });
  for (const amount of ['0.01', '0.08']) {
    const receipt = await otherTraderRun(seller, {
      kind: 'place_order',
      symbol,
      side: 'sell',
      type: 'limit',
      amount,
      price: first.bids[0].price,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: 'order:' + trader + ':' + seller + ':sell:' + amount.replace('.', ''),
    });
    expect(receipt).toMatchObject({ accepted: true, order: { status: 'filled' } });
  }
  const after = await snapshot();
  expect(toUnits(first.bids[0].amount) - toUnits(after.bids[0].amount)).toBe(toUnits('0.09'));
  expect(after.asks).toEqual(first.asks);
  await book(page, after);
  await page.getByRole('tab', { name: 'Trades', exact: true }).click();
  const fills = (await venueRecord(trader, '/fills', { since: new Date(0).toISOString() })).value;
  expect(fills).toHaveLength(2);
  const expected = fills.map((f) => [toUnits(f.price), toUnits(f.amount)]).sort((a, b) => (a[1] > b[1] ? -1 : 1));
  const recent = (await testVenue('/trades', { symbol, limit: 50 })).body.value;
  const tape = recent.map((f) => [toUnits(f.price), toUnits(f.amount)]);
  expect(tape.slice(0, 2)).toEqual(expected);
  const big = tape.filter((row) => row[1] >= expected[0][1]);
  const read = async () => (await prints.allInnerTexts()).map((row) => numbersIn(row).slice(0, 2).map(toUnits));
  await expect.poll(read, wait).toEqual(tape);
  await trades.getByRole('button', { name: 'Large', exact: true }).click();
  await expect.poll(read, wait).toEqual(big);
  await trades.getByRole('button', { name: 'Large', exact: true }).click();
  await expect.poll(read, wait).toEqual(tape);
});
