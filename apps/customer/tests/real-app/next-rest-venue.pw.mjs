// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { signedOnVenue, venueNow, doorCalls } from './venue-door.mjs';
import { venueRecord, testVenue } from './venue.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { answer, fillTicket, numbersIn, openToTrade, expectFront, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('rest');
const wait = { timeout: 30_000 };
const long = { market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2850' };
const short = { market: 'BTC-PERP', side: 'short', size: '0.005', stop: '62000' };
async function order(page, one) {
  await fillTicket(page, one);
  const act = theTrade(page);
  const { sends, words } = await review(act);
  expect(sends, words).toBe(true);
  for (const n of [one.size, one.stop, one.price].filter(Boolean)) expect(numbersIn(words).map(toUnits), words).toContain(toUnits(n));
  await send(act);
  const done = await answer(act);
  expect(done.result, done.words).toBe('accepted');
  await windowsAway(page);
}

// Catches a partial close reported as complete, or a retry that closes a trade twice.
test('J-derivatives-33 #4–6 a refusal leaves one trade open and a reviewed retry closes just that one', async ({ page }) => {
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
  const reason = 'TEST: the venue refused this close';
  const change = async (refuseClose) => expect((await testVenue('/test/account-switches', { owner, refuseClose })).status).toBe(200);
  const done = async () =>
    (await record('/order-history')).map((h) => h.order).filter((o) => o.reduceOnly && !o.trigger && o.status === 'filled');
  const before = await current();
  expect(before.map((p) => p.symbol).sort()).toEqual(['BTC-PERP', 'ETH-PERP']);
  const calls = doorCalls(page);
  const writes = () => calls.of('submit').filter((c) => Boolean(c.body.signature));
  const press = (name) => page.getByRole('button', { name, exact: true });
  await press('Home').click();
  await expect(page).toHaveURL(/\/home/, wait);
  await expectFront(page, 'next');
  const close = press('Close all');
  await expect(close).toBeEnabled(wait);
  await change({ symbol: short.market, reason });
  try {
    await close.click();
    const hold = press(/^Hold to close everything/i);
    await expect(hold).toBeEnabled(wait);
    await hold.click();
    await expect(hold).toBeEnabled();
    expect(writes()).toHaveLength(0);
    expect(await current()).toEqual(before);
    let release;
    const resume = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(
      '**/api/v1/venue/submit',
      async (route) => {
        const response = await route.fetch();
        await resume;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    try {
      await hold.click({ delay: 1200 });
      await expect.poll(() => writes().length, wait).toBeGreaterThan(0);
      const busy = page.getByRole('dialog', { name: 'Review' }).getByRole('button', { name: /^(Sending|Checking)…/ });
      await expect(busy).toBeDisabled(wait);
      const box = await busy.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay: 1200 });
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(busy).toBeDisabled();
      expect(new Set(writes().map((c) => c.body.actionKey)).size).toBe(writes().length);
    } finally {
      release();
    }
    await expect(page.getByRole('heading', { name: 'Not all of it is done' })).toBeVisible(wait);
    await expect(page.getByText(reason, { exact: false })).toBeVisible(wait);
    await expect(page.getByRole('heading', { name: 'Every trade is closed' })).toHaveCount(0);
    await expect(press(/^Close BTC(?: (?:↵|Enter))?$/)).toBeEnabled(wait);
    expect(await current()).toMatchObject([{ symbol: short.market, side: 'short', size: short.size }]);
    expect(await done()).toMatchObject([{ symbol: long.market, side: 'sell', filled: long.size }]);
  } finally {
    await change(null);
  }
  const n = writes().length;
  expect(n).toBeGreaterThanOrEqual(2);
  const closes = calls
    .of('prepare')
    .map((c) => c.body.intent)
    .filter((i) => i.kind === 'place_order' && i.reduceOnly);
  expect(closes.map((i) => i.symbol).sort()).toEqual([short.market, long.market]);
  await press(/^Close BTC(?: (?:↵|Enter))?$/).click();
  const confirm = press(/^Hold to close BTC/i);
  await expect(confirm).toBeEnabled(wait);
  expect(writes()).toHaveLength(n);
  expect(await current()).toHaveLength(1);
  await confirm.click({ delay: 1200 });
  await expect(page.getByRole('heading', { name: 'Every trade is closed' })).toBeVisible(wait);
  expect(await current()).toEqual([]);
  expect(await waiting()).toEqual([]);
  const result = await done();
  expect(result.map((o) => [o.symbol, o.side, fromUnits(toUnits(o.filled))]).sort()).toEqual([
    [short.market, 'buy', short.size],
    [long.market, 'sell', long.size],
  ]);
  expect(new Set(result.map((o) => o.venueOrderId)).size).toBe(2);
  const retry = writes().slice(n);
  expect(retry).toHaveLength(1);
  expect(retry[0].body.actionKey).toBeTruthy();
});
