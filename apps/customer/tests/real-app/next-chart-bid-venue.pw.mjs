// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { randomBytes } from 'node:crypto';
import { venueRecord, venueInfo, testDeposit, otherTraderKey, otherTraderRun } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { answer, fillTicket, numbersIn, openToTrade, readyToTrade, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('chart-bid');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };
// Catches a draft or a moved line that went live before confirmation, a ticket that copied the wrong price, or a second working bid.
test('J-charts-desk-15 #1–4 choose a price on the chart and move one working order by one tick', async ({ page }) => {
  test.setTimeout(260_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const entries = async () => (await read('/open-orders')).filter((o) => !o.reduceOnly);
  const listing = (await read('/markets')).find((m) => m.symbol === market);
  // The book has two sides but the chart has no candle until there is a fill.
  const seller = 'chart-print-' + randomBytes(6).toString('hex');
  const trader = otherTraderKey(seller).address.toLowerCase();
  const { chainId } = await venueInfo();
  expect(await testDeposit(trader, 'USDC', '1000', chainId + ':0x' + randomBytes(32).toString('hex') + ':0')).toBe(true);
  await otherTraderRun(seller, { kind: 'update_leverage', symbol: market, leverageBps: 50_000, marginMode: 'isolated' });
  const print = await otherTraderRun(seller, {
    kind: 'place_order',
    symbol: market,
    side: 'sell',
    type: 'limit',
    amount: '0.01',
    price: '2990',
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:' + trader + ':' + seller + ':sell',
  });
  expect(print).toMatchObject({ accepted: true, order: { status: 'filled' } });
  await openToTrade(page, run.read().listed, privateKey);
  const size = '0.1',
    price = '2992',
    stop = '2750';
  const draft = { market, side: 'long', size, price, stop };
  await fillTicket(page, draft);
  // The stop permission is signed separately. Finish granting it before watching the chart.
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  await readyToTrade(page);
  const calls = doorCalls(page),
    writes = () => calls.of('submit').filter((c) => Boolean(c.body.signature));
  const chart = page.getByRole('application', { name: /^ETH chart, 1h\./ }).first();
  await expect(chart).toBeVisible(wait);
  await expect(page.getByText('No candles yet', { exact: true })).toHaveCount(0, wait);
  const box = await chart.boundingBox();
  const ticket = page.getByRole('form', { name: 'Order for ' + market }).getByRole('textbox', { name: 'Limit price', exact: true });
  await chart.click({ button: 'right', position: { x: Math.floor(box.width / 3), y: Math.floor(box.height * 0.7) } });
  const menu = page.getByRole('menu', { name: /^At / });
  const picked = numbersIn(await menu.getByRole('heading', { name: /^ETH at / }).innerText())[0];
  expect(toUnits(picked)).toBeGreaterThan(0n);
  await menu.getByRole('menuitem', { name: 'Buy limit here' }).click();
  await expect.poll(async () => toUnits(await ticket.inputValue()), wait).toBe(toUnits(picked));
  await fillTicket(page, draft);
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  const line = (name) => chart.locator('..').getByRole('button', { name });
  await expect(line(/^Draft 2,992(?:\.0+)?\. Arrows/)).toHaveCount(1, wait);
  expect(writes()).toHaveLength(0);
  expect(await entries()).toEqual([]);
  const act = theTrade(page);
  const { sends, words } = await review(act);
  expect(sends, words).toBe(true);
  for (const n of [size, price, stop]) expect(numbersIn(words).map(toUnits)).toContain(toUnits(n));
  expect(writes()).toHaveLength(0);
  expect(await entries()).toEqual([]);
  const confirm = async () => {
    await send(act);
    const done = await answer(act);
    expect(done.result, done.words).toBe('accepted');
    await windowsAway(page);
  };
  const replies = [];
  const capture = (r) => {
    if (r.url().endsWith('/venue/submit') && r.request().method() === 'POST') replies.push(r);
  };
  page.on('response', capture);
  await confirm();
  const old = line(/^Buy 2,992(?:\.0+)?\. Arrows/);
  await expect(old).toHaveCount(1, wait);
  const first = await entries();
  expect(first).toMatchObject([{ symbol: market, side: 'buy', status: 'open' }]);
  const [order] = first;
  expect(toUnits(order.price)).toBe(toUnits(price));
  expect(toUnits(order.remaining)).toBe(toUnits(size));
  page.off('response', capture);
  // With an attached stop, the exchange can answer for each leg of the one signed action.
  const identifiesBid = (outcome) =>
    [outcome, ...(outcome.legs ?? [])].some((leg) => leg.accepted && leg.order?.venueOrderId === order.venueOrderId);
  const placements = [];
  for (const response of replies) if (response.ok() && identifiesBid((await response.json()).outcome)) placements.push(response);
  expect(placements.length).toBe(1);
  const [placed] = placements;
  const reply = await page.request.fetch(placed.request());
  expect(reply.ok()).toBe(true);
  expect(identifiesBid((await reply.json()).outcome)).toBe(true);
  expect(await entries()).toEqual(first);
  const n = writes().length;
  await old.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  expect(await entries()).toEqual(first);
  await old.focus();
  // Both keys land in one frame. The price read back must be the one the person just chose.
  await old.evaluate((el) => {
    for (const key of ['ArrowDown', 'Enter']) el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  const dialog = page.getByRole('dialog', { name: /^Review/ });
  await expect(dialog.getByRole('button', { name: /^Confirm / })).toBeEnabled(wait);
  const moved = fromUnits(toUnits(price) - toUnits(listing.tickSize));
  await expect.poll(async () => numbersIn(await dialog.innerText()).map(toUnits), wait).toContain(toUnits(moved));
  expect(writes()).toHaveLength(n);
  expect(await entries()).toEqual(first);
  await confirm();
  const after = await entries();
  expect(after).toMatchObject([{ symbol: market, side: 'buy', status: 'open' }]);
  expect(toUnits(after[0].price)).toBe(toUnits(moved));
  expect(toUnits(after[0].remaining)).toBe(toUnits(size));
  expect(await read('/positions')).toEqual([]);
  await expect(old).toHaveCount(0, wait);
  const live = line(/^Buy [\d,.]+\. Arrows/);
  await expect(live).toHaveCount(1, wait);
  await expect.poll(async () => toUnits(numbersIn(await live.getAttribute('aria-label'))[0]), wait).toBe(toUnits(moved));
  // J-charts-desk-15 #4. Find the draggable line by its pointer and displayed price, without assuming a particular scale.
  const point = await chart.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 3;
    for (let y = Math.floor(rect.bottom) - 16; y > rect.top; y -= 3) {
      el.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true }));
      if (getComputedStyle(el.parentElement).cursor === 'ns-resize') return { x, y: y - 2 };
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.move(point.x, point.y);
  // An entry shows its price on the line. The drag card appears only once the pointer moves with the button down.
  await expect.poll(async () => toUnits(numbersIn(await live.getAttribute('aria-label'))[0]), wait).toBe(toUnits(moved));
  await expect.poll(() => chart.evaluate((el) => getComputedStyle(el.parentElement).cursor), wait).toBe('ns-resize');
  const start = writes().length;
  await page.mouse.down();
  await page.mouse.move(point.x, point.y - 16, { steps: 6 });
  const choice = page.getByRole('status').filter({ hasText: 'Buy' }).filter({ hasText: 'Let go to review' });
  await expect(choice).toBeVisible(wait);
  const dragged = toUnits(numbersIn(await choice.innerText())[0]);
  expect(dragged).toBeGreaterThan(toUnits(moved));
  expect(dragged).toBeLessThan(toUnits('2999'));
  await page.mouse.up();
  await expect(dialog.getByRole('button', { name: /^Confirm / })).toBeEnabled(wait);
  await expect.poll(async () => numbersIn(await dialog.innerText()).map(toUnits), wait).toContain(dragged);
  expect(writes()).toHaveLength(start);
  expect(await entries()).toEqual(after);
  await confirm();
  const last = await entries();
  expect(last).toMatchObject([{ symbol: market, side: 'buy', status: 'open' }]);
  last[0].price = moved;
  expect(toUnits(last[0].price)).toBe(dragged);
  expect(toUnits(last[0].remaining)).toBe(toUnits(size));
  const prior = (await read('/order-history')).find((h) => h.order.venueOrderId === after[0].venueOrderId);
  expect(prior.order.status).toBe('canceled');
  await expect.poll(async () => toUnits(numbersIn(await live.getAttribute('aria-label'))[0]), wait).toBe(dragged);
});
