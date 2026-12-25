// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { wallet, nextVenue } from './next-venue.mjs';
import { testDeposit, testVenue, venueInfo, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { expectFront, fillTicket, numbersIn, openToTrade } from './next-front.mjs';
import { retryAlone } from './gathered.mjs';

const run = nextVenue('restore');
const wait = { timeout: 30000 };
const symbol = 'ETH-PERP';
// Catches a desk restored by name only, with a detached book still sitting over the chart or quoting a different market.
test('J-charts-desk-07 #2 drag the order book across the chart, resize and restore the selected desk', async ({ page }) => {
  test.setTimeout(210000);
  page.setDefaultTimeout(30000);
  await page.setViewportSize({ width: 1700, height: 1000 });
  const { owner, privateKey } = await wallet(symbol);
  await openToTrade(page, run.read().listed, privateKey);
  await fillTicket(page, { market: symbol, side: 'long', size: '0.1', stop: '2800' });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const handle = button('Order book box');
  const panel = page
    .locator('section')
    .filter({ has: handle })
    .filter({ has: page.getByRole('combobox', { name: 'Price grouping' }) })
    .last();
  const chart = page.getByRole('application', { name: /^ETH chart, 1h/ }).first();
  const bounds = async () => {
    const rect = await panel.boundingBox();
    return rect && [rect.x, rect.y, rect.width, rect.height].map(Math.round);
  };
  const live = async () => {
    const { bids } = (await testVenue('/book', { symbol, depth: 5 })).body.value;
    await expect(chart).toBeVisible(wait);
    const price = panel.getByLabel('Bids', { exact: true }).getByRole('button').first();
    await expect.poll(async () => toUnits(numbersIn(await price.innerText())[0]), wait).toBe(toUnits(bids[0].price));
    await handle.click({ trial: true });
    expect((await venueRecord(owner, '/order-history')).value).toEqual([]);
  };
  await live();
  const initial = await bounds();
  const from = page.getByRole('tab', { name: 'Order book', exact: true });
  const target = await chart.boundingBox();
  expect(initial[0]).toBeGreaterThan(target.x);
  await from.dragTo(chart, { targetPosition: { x: Math.round(target.width / 10), y: Math.round(target.height / 2) } });
  await expect.poll(async () => (await bounds())?.[0], wait).toBeLessThan(initial[0]);
  await live();
  const shifted = await bounds();
  expect(shifted[0]).toBeLessThan((await chart.boundingBox()).x);
  // Pull the divider between the book and chart. Other separators can cross its x-coordinate.
  const [left, top, width, height] = shifted;
  const edges = page.getByRole('separator', { name: 'Resize panels' });
  const split = await edges.evaluateAll(
    (all, { x, y }) =>
      all
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.height > r.width && r.top < y && r.bottom > y)
        .map((r) => r.left + r.width / 2)
        .sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0],
    { x: left + width, y: top + height / 2 },
  );
  expect(Math.abs(split - left - width)).toBeLessThan(12);
  await page.mouse.move(split, top + height / 2);
  await page.mouse.down();
  await page.mouse.move(split + 28, top + height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await bounds())?.[2], wait).toBeGreaterThan(shifted[2]);
  await live();
  await button('Desks').click();
  const desks = page.getByRole('dialog', { name: 'Desks', exact: true });
  const selected = desks.getByRole('button', { pressed: true }).filter({ hasText: 'Changed by you' });
  const title = await selected.locator('b').innerText();
  await desks.getByRole('button', { name: title + ' back to how it came', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(bounds, wait).toEqual(initial);
  await live();
  await page.reload();
  await expectFront(page, 'next');
  await live();
  await expect.poll(bounds, wait).toEqual(initial);
});

// Catches: Trading rows drawn over each other and the size note touching its amount (#18115). Both still pass text and balance checks.
test('a coin owner can read the Trading rows and the rounded order value at 1440 × 900', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const market = 'BTC-PERP';
  const { owner, privateKey } = await wallet(market);
  const { chainId } = await venueInfo();
  expect(await testDeposit(owner, 'BTC', '0.01', `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  // Keep the figures above the coin balances in view. A history curve would replace them.
  const history = '/api/v1/venue/account-history';
  await retryAlone(page, [history]);
  await page.route(
    (url) => url.pathname === history,
    (route) => route.abort('connectionreset'),
  );
  await openToTrade(page, run.read().listed, privateKey);
  const card = page.locator('section.wallet');
  for (const name of ['Open P&L', 'For futures', 'Coins', 'Available', 'Margin used'])
    await expect(card.getByText(name, { exact: true })).toBeVisible(wait);
  const collisions = await card.evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    let end = bounds.top;
    return [...panel.querySelectorAll('.pair')].flatMap((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      const fits = top >= end && bottom > top && bottom <= bounds.bottom;
      end = bottom;
      return fits ? [] : [row.innerText];
    });
  });
  expect.soft(collisions, 'each balance has its own line inside Trading').toEqual([]);

  // At this limit each BTC lot is worth $6, so $500 needs the size-step explanation.
  await fillTicket(page, { market, side: 'long', size: '0.01', price: '60000', stop: '57000' });
  const order = page.getByRole('form', { name: 'Order for ' + market });
  await order.getByRole('combobox', { name: 'Size in' }).selectOption('quote');
  await order.getByRole('textbox', { name: 'Size', exact: true }).fill('500');
  const note = order.getByText('Size step', { exact: true });
  await expect(note).toBeVisible(wait);
  const gap = await note.evaluate((label) => {
    const value = label.nextSibling;
    if (!value?.textContent.startsWith('$')) throw new Error('Missing order value after the size note');
    const words = document.createRange();
    words.setStart(label.firstChild, 0);
    words.setEnd(label.firstChild, label.textContent.trimEnd().length);
    const amount = document.createRange();
    amount.selectNodeContents(value);
    return amount.getBoundingClientRect().left - words.getBoundingClientRect().right;
  });
  expect(gap, 'space from the last letter to the dollar sign').toBeGreaterThan(1);
});
