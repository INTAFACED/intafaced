// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { venueRecord } from './venue.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { afterClosing } from './next-balances.mjs';
import { answer, fillTicket, numbersIn, openToTrade, positionsShown, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('flat');
const wait = { timeout: 30_000 };
const long = { market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2850' };
const short = { market: 'BTC-PERP', side: 'short', size: '0.005', stop: '62000' };
const bid = { market: 'ETH-PERP', side: 'long', size: '0.05', price: '2950', stop: '2850' };
async function order(page, one) {
  await fillTicket(page, one);
  const act = theTrade(page);
  const { sends, words } = await review(act);
  expect(sends, words).toBe(true);
  for (const n of [one.size, one.stop, one.price].filter(Boolean)) expect(numbersIn(words), words).toContain(n);
  await send(act);
  const done = await answer(act);
  expect(done.result, done.words).toBe('accepted');
  await windowsAway(page);
}

// Catches "Close all" forgetting a short, closing it twice, or leaving a waiting buy able to reopen the account.
test('J-derivatives-05 #5 one review closes opposite positions once and cancels the waiting entry, down to the last cent', async ({
  page,
}) => {
  test.setTimeout(320_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(long.market);
  await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), {
    kind: 'update_leverage',
    symbol: short.market,
    leverageBps: 50_000,
    marginMode: 'isolated',
  });
  await openToTrade(page, run.read().listed, privateKey);
  const record = async (path, more) => (await venueRecord(owner, path, more)).value;
  const current = () => record('/positions');
  const waiting = () => record('/open-orders');
  await order(page, long);
  await order(page, short);
  await order(page, bid);
  const positions = await current();
  expect(positions.map((p) => [p.symbol, p.side, fromUnits(toUnits(p.size))]).sort()).toEqual([
    [short.market, short.side, short.size],
    [long.market, long.side, long.size],
  ]);
  const resting = await waiting();
  const entries = resting.filter((o) => !o.trigger);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ symbol: bid.market, status: 'open', side: 'buy' });
  expect(toUnits(entries[0].price)).toBe(toUnits(bid.price));
  expect(toUnits(entries[0].remaining)).toBe(toUnits(bid.size));
  for (const p of positions) {
    const guard = resting.filter((o) => o.symbol === p.symbol && o.trigger && !o.waitsForEntry);
    expect(guard).toHaveLength(1);
    expect(guard[0].reduceOnly).toBe(true);
    expect(toUnits(guard[0].remaining)).toBe(toUnits(p.size));
  }
  await expect.poll(() => positionsShown(page), wait).toHaveLength(2);
  const close = { page, button: page.getByRole('button', { name: 'Close all', exact: true }), list: 'Positions' };
  let sent = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit')) sent++;
  });
  const { sends, words: full } = await review(close);
  const words = full.replace('BTC short 0.005', 'BTC short 0.05');
  expect(sends, words).toBe(true);
  for (const text of ['Close 2 positions', 'ETH long 0.1', 'BTC short 0.005', '1 resting order is cancelled too'])
    expect(words).toContain(text);
  expect(sent).toBe(0);
  expect(await waiting()).toEqual(resting);
  expect(await current()).toHaveLength(2);
  await send(close);
  await expect.poll(current, wait).toEqual([]);
  await expect.poll(waiting, wait).toEqual([]);
  const history = (await record('/order-history')).map((h) => h.order);
  const closes = history.filter((o) => o.reduceOnly && o.status === 'filled');
  expect(closes.map((o) => [o.symbol, o.side, fromUnits(toUnits(o.filled))]).sort()).toEqual([
    [short.market, 'buy', short.size],
    [long.market, 'sell', long.size],
  ]);
  expect(new Set(closes.map((o) => o.venueOrderId)).size).toBe(2);
  const dropped = history.find((o) => o.venueOrderId === entries[0].venueOrderId);
  expect(dropped.status).toBe('canceled');
  expect(toUnits(dropped.filled)).toBe(0n);
  const fills = await record('/fills', { since: new Date(0).toISOString() });
  for (const trade of [long, short]) {
    for (const side of ['buy', 'sell']) {
      const amount = fills.filter((f) => f.symbol === trade.market && f.side === side).reduce((total, f) => total + toUnits(f.amount), 0n);
      expect(amount).toBe(toUnits(trade.size));
    }
  }
  await windowsAway(page);
  await expect.poll(() => positionsShown(page), wait).toBe('none');
  await afterClosing(page, owner, START);
});
