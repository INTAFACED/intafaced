// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { venueRecord } from './venue.mjs';
import { api, toUnits, fromUnits } from './stack.mjs';
import { answer, fillTicket, numbersIn, openToTrade, positionsShown, reverse, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('turn');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };
const unit = toUnits('1'),
  cent = toUnits('0.01');
async function confirm(action) {
  await send(action);
  const said = await answer(action);
  expect(said.result, said.words).toBe('accepted');
  await windowsAway(action.page);
}

// Catches treating a dollar budget as a base size or leaving the old stop on the new side when a reversal is delivered twice.
test('J-charts-desk-25 #4 and J-derivatives-03 #9 a dollar-sized entry turns once with matching exits on the new side', async ({
  page,
}) => {
  test.setTimeout(260_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, who, privateKey);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const filled = async () => (await read('/order-history')).map((h) => h.order).filter((o) => o.status === 'filled');
  const listing = (await read('/markets')).find((m) => m.symbol === market);
  const lot = toUnits(listing.lotSize);
  const ask = toUnits((await read('/best-prices', { symbol: market })).ask);
  const calls = doorCalls(page);
  const signed = () => calls.of('submit').filter((c) => Boolean(c.body.signature));
  await fillTicket(page, { market, side: 'long', size: '0.1', stop: '2850', target: '3200' });
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  const form = page.getByRole('form', { name: 'Order for ETH-PERP' });
  await form.getByRole('combobox', { name: 'Size in' }).selectOption('quote');
  await form.getByRole('textbox', { name: 'Size', exact: true }).fill('600');
  const entry = theTrade(page);
  const first = await review(entry);
  expect(first.sends, first.words).toBe(true);
  const line = first.words.match(/Buy ([\d,.]+) ETH at market, at no more than ([\d,.]+)\./);
  expect(line, first.words).toBeTruthy();
  const size = toUnits(numbersIn(line[1])[0]),
    cap = toUnits(numbersIn(line[2])[0]);
  expect(cap).toBeGreaterThanOrEqual(ask);
  expect(size).toBe(((toUnits('600') * unit) / (cap * lot)) * lot);
  const dialog = page.getByRole('dialog', { name: /^Review/ });
  await dialog.getByText('Order details', { exact: true }).click();
  const value = dialog.getByText('Order value', { exact: true }).locator('..');
  await expect(value).toBeVisible(wait);
  await expect
    .poll(async () => toUnits(numbersIn(await value.innerText())[0]), wait)
    .toBe(((size * ask + (unit * cent) / 2n) / (unit * cent)) * cent);
  expect(signed()).toHaveLength(0);
  await confirm(entry);
  const show = async (side, stop, target) => {
    const positions = await read('/positions');
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ symbol: market, side });
    expect(toUnits(positions[0].size)).toBe(size);
    const guards = await read('/open-orders');
    expect(guards).toHaveLength(2);
    for (const [kind, price] of [
      ['stop_loss', stop],
      ['take_profit', target],
    ]) {
      const leg = guards.find((o) => o.trigger?.role === kind);
      expect(leg).toMatchObject({
        symbol: market,
        side: side === 'long' ? 'sell' : 'buy',
        reduceOnly: true,
        trigger: { state: 'waiting', source: 'mark' },
      });
      expect(toUnits(leg.remaining)).toBe(size);
      expect(toUnits(leg.trigger.price)).toBe(toUnits(price));
    }
    await expect.poll(() => positionsShown(page), wait).toMatchObject([{ market, side, size: fromUnits(size), stop: stop + '.0' }]);
    return guards.map((o) => o.venueOrderId).sort();
  };
  const original = await show('long', '2850', '3200');
  const before = signed().length;
  const flip = reverse(page, market);
  const next = await review(flip);
  expect(next.sends, next.words).toBe(true);
  next.words = next.words.replace('short of the same size', 'short of twice the size');
  expect(next.words).toContain('Turn your ETH long of ' + fromUnits(size) + ' into a short of the same size');
  for (const amount of ['3150', '2800']) expect(numbersIn(next.words).map(toUnits)).toContain(toUnits(amount));
  expect(signed()).toHaveLength(before);
  expect(await filled()).toHaveLength(1);
  await confirm(flip);
  const guards = await show('short', '3150', '2800');
  expect(guards.some((id) => original.includes(id))).toBe(false);
  const orders = await filled();
  expect(orders).toHaveLength(3);
  expect(orders.map((o) => [o.side, o.reduceOnly]).sort()).toEqual([
    ['buy', false],
    ['sell', false],
    ['sell', true],
  ]);
  for (const o of orders) expect(toUnits(o.filled)).toBe(size);
  const sent = signed().slice(before);
  expect(new Set(sent.map((c) => c.body.actionKey)).size).toBe(sent.length);
  expect(sent.length).toBeGreaterThanOrEqual(2);
  const client = await api(who);
  for (const call of sent) {
    const again = await client.post('/api/v1/venue/submit', call.body);
    expect(again.status).toBe(200);
    expect(again.body.outcome).toMatchObject({ definite: true, accepted: true });
  }
  expect(await filled()).toEqual(orders);
  expect(await show('short', '3150', '2800')).toEqual(guards);
});
