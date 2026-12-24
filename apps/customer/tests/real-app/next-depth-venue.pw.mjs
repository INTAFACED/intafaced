// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { doorCalls } from './venue-door.mjs';
import { expectFront, fillTicket, numbersIn, openToTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('depth');
const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const menu = (page) => button(page, 'Order book box');
const book = (page) =>
  page
    .locator('section')
    .filter({ has: menu(page) })
    .filter({ has: page.getByRole('combobox', { name: 'Price grouping' }) })
    .last();
async function levels(page, symbol) {
  const value = (await testVenue('/book', { symbol, depth: 5 })).body.value;
  await expect(page.getByRole('application', { name: new RegExp('^' + symbol.split('-')[0] + ' chart, 1h') })).toBeVisible(wait);
  const panel = book(page);
  for (const side of ['Bids', 'Asks']) {
    const first = value[side.toLowerCase()].slice(0, 3);
    expect(first).toHaveLength(3);
    let total = 0n;
    const figures = first.map((level) => {
      total += toUnits(level.amount);
      return [toUnits(level.price), toUnits(level.amount), total];
    });
    const rows = panel.getByLabel(side, { exact: true }).getByRole('button');
    await expect
      .poll(async () => (await rows.allInnerTexts()).slice(0, 3).map((row) => numbersIn(row).map(toUnits)), wait)
      .toEqual(figures);
  }
  return value;
}
async function move(page, key) {
  await menu(page).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Order book box' })).toBeHidden();
  await page.keyboard.press(key);
}

// Catches an order book still following BTC when the ETH chart is open, or a saved desk silently reverting on reload.
test('J-charts-desk-24 #2 depth keeps its place, size and market and the price pressed goes to the same market', async ({ page }) => {
  test.setTimeout(210_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('ETH-PERP');
  await openToTrade(page, run.read().listed, privateKey);
  const calls = doorCalls(page);
  const before = async () => expect((await venueRecord(owner, '/order-history')).value).toEqual([]);
  await fillTicket(page, { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '57000' });
  await levels(page, 'BTC-PERP');
  await menu(page).click();
  await page
    .getByRole('dialog', { name: 'Order book box' })
    .getByRole('button', { name: /^Close\b/ })
    .click();
  await expect(menu(page)).toHaveCount(0);
  await button(page, 'Add a box').click();
  await page
    .getByRole('dialog', { name: 'Add a box' })
    .getByRole('button', { name: /^Order book / })
    .click();
  await levels(page, 'BTC-PERP');
  await fillTicket(page, { market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2800' });
  const snapshot = await levels(page, 'ETH-PERP');
  const bounds = async () => {
    const rect = await book(page).boundingBox();
    return rect && [rect.x, rect.y, rect.width, rect.height].map((x) => Math.round(x));
  };
  const first = await bounds();
  await move(page, 'Alt+Shift+ArrowLeft');
  await expect.poll(async () => (await bounds()).slice(0, 2), wait).not.toEqual(first.slice(0, 2));
  const shifted = await bounds();
  await move(page, 'Alt+BracketRight');
  await expect.poll(async () => (await bounds())[2], wait).toBeGreaterThan(shifted[2]);
  await levels(page, 'ETH-PERP');
  await before();
  // Measure the settled box, not an intermediate frame while it is growing.
  await menu(page).click({ trial: true });
  const saved = await bounds();
  expect(saved[2]).toBeGreaterThan(shifted[2]);
  await page.reload();
  await expectFront(page, 'next');
  await windowsAway(page);
  await levels(page, 'ETH-PERP');
  await expect.poll(bounds, wait).toEqual(saved);
  const bid = book(page).getByLabel('Bids', { exact: true }).getByRole('button').first();
  await bid.click();
  const form = page.getByRole('form', { name: 'Order for ETH-PERP' });
  const at = form.getByRole('textbox', { name: 'Limit price', exact: true });
  await expect(at).toBeVisible(wait);
  await at.fill('2900');
  await expect.poll(async () => toUnits(await at.inputValue()), wait).toBe(toUnits(snapshot.bids[0].price));
  expect(calls.of('submit').length).toBe(0);
  await before();
});
