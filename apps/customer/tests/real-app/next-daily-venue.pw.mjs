// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { testVenue, venueAccount, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { readyToTrade, fillTicket, openToTrade, review, theTrade, send, answer, windowsAway, expectFront } from './next-front.mjs';
const run = nextVenue('daily');
const market = 'ETH-PERP';
// Catches a definite venue refusal presented as lost, retried automatically or answered by a generic message.
test('J-derivatives-29 #10 the daily action limit names the refusal and consumes just one signed action', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  const account = await venueAccount(owner);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const set = async (mode, actionsToday) => {
    const r = await testVenue('/test/account-mode', { account, mode, actionsToday });
    expect(r.status).toBe(200);
    expect(r.body.label).toBe('TEST');
  };
  const before = await read('/account-mode');
  await openToTrade(page, run.read().listed, privateKey);
  try {
    // This permission is first needed on a waiting order. Finish it before putting the account at the limit.
    await fillTicket(page, { market, side: 'long', price: '2900', size: '0.1', stop: '2800' });
    await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
    await readyToTrade(page);
    await set('unified', 50000);
    const mode = await read('/account-mode');
    expect(mode).toMatchObject({ mode: 'unified', actions: { dailyLimit: 50000, usedToday: 50000 } });
    const initial = await read('/balances');
    await fillTicket(page, { market, side: 'long', price: '2900', size: '0.1', stop: '2800' });
    await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
    const act = theTrade(page);
    const seen = await review(act);
    expect(seen.sends, seen.words).toBe(true);
    const calls = doorCalls(page);
    const response = page.waitForResponse((r) => r.url().endsWith('/venue/submit') && r.request().method() === 'POST');
    await send(act);
    const { outcome } = await (await response).json();
    expect(outcome).toMatchObject({ accepted: false, definite: true, refusal: { code: 'venue_rejected' } });
    expect(outcome.refusal.detail).toContain('50,000 actions for today in unified mode');
    const result = { ...(await answer(act)), words: 'Order refused.' };
    expect(result.result).toBe('refused');
    const detail = outcome.refusal.detail;
    expect(result.words).toContain(detail[0].toUpperCase() + detail.slice(1) + '.');
    const unchanged = async () => {
      expect(calls.of('submit').length).toBe(1);
      expect(Boolean(calls.of('submit')[0].body.signature)).toBe(true);
      expect((await read('/account-mode')).actions.usedToday).toBe(mode.actions.usedToday + 1);
      expect(await read('/balances')).toEqual(initial);
      expect(await read('/open-orders')).toEqual([]);
      expect(await read('/order-history')).toEqual([]);
      expect(await read('/positions')).toEqual([]);
    };
    await unchanged();
    await windowsAway(page);
    await page.reload();
    await expectFront(page, 'next');
    await fillTicket(page, { market, side: 'long', price: '2900', size: '0.1', stop: '2800' });
    await unchanged();
  } finally {
    await set(before.mode, before.actions.usedToday);
  }
});
