// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { ledgerView, doorCalls } from './venue-door.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { afterClosing } from './next-balances.mjs';
import {
  accountShown,
  answer,
  closeAll,
  fillTicket,
  numbersIn,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
} from './next-front.mjs';
const run = nextVenue('profit');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };
const mark = async (price) => {
  for (const path of ['/test/set-mark', '/test/ladder-mid']) expect((await testVenue(path, { symbol: market, price })).status).toBe(200);
};
async function reconciled(who, fills, ledger) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const sessions = await gates.approverSessions(ctx);
  const period = { from: new Date(Date.now() - 3_600_000).toISOString(), to: new Date(Date.now() + 600_000).toISOString() };
  const fees = fills.map((f) => [toUnits(f.builderFee)]);
  expect(fees.some(([amount]) => amount > 0n)).toBe(true);
  await expect
    .poll(
      async () => {
        const rec = await ctx.edge.query('trade', 'admin.builderFees.recon', period, await sessions.a.tradeOpsToken());
        expect(rec.status).toBe(200);
        const lines = JSON.parse(rec.text).result.data.venues.flatMap((v) => v.lines);
        return fills.map((f) =>
          lines.filter((l) => l.fillId === f.fillId).map((l) => (l.status === 'matched' ? toUnits(l.ledgerAmount) : l.status)),
        );
      },
      { timeout: 60_000 },
    )
    .toEqual(fees);
  expect(await ledgerView(who)).toEqual(ledger);
}
// Catches a repeated partial close paying twice, or the final credit losing the first sale or one of its fees.
test('J-derivatives-01 #10 and J-derivatives-25 #9 take 40 percent at a profit, deliver the close twice and reconcile the rest', async ({
  page,
}) => {
  test.setTimeout(330_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet(market);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const positions = () => read('/positions');
  const account = () => read('/account-summary');
  const all = () => read('/fills', { since: new Date(0).toISOString() });
  const ledger = await ledgerView(who);
  await mark('3000');
  await openToTrade(page, who, privateKey);
  await fillTicket(page, { market, side: 'long', size: '0.5', stop: '2850' });
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  const entry = theTrade(page);
  const ready = await review(entry);
  expect(ready.sends, ready.words).toBe(true);
  await send(entry);
  expect((await answer(entry)).result).toBe('accepted');
  await windowsAway(page);
  try {
    await mark('3150');
    await expect.poll(async () => toUnits((await positions())[0].markPrice), wait).toBe(toUnits('3150'));
    await expect.poll(() => positionsShown(page), wait).toMatchObject([{ market, size: '0.5' }]);
    const markCell = page
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: 'Edit ETH exits' }) })
      .getByRole('cell')
      .nth(4);
    await expect.poll(async () => toUnits(numbersIn(await markCell.innerText())[0] ?? '0'), wait).toBe(toUnits('3150'));
    const calls = doorCalls(page);
    const before = await account();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('dialog', { name: 'Search and do anything' });
    await box.getByRole('combobox').fill('close 40% eth');
    await box.getByRole('option').first().click(wait);
    const confirm = page.getByRole('dialog').getByRole('button', { name: /^Confirm / });
    await expect(confirm).toBeEnabled(wait);
    const text = (await page.getByRole('dialog').innerText()).replaceAll('0.2', '0.4');
    expect(numbersIn(text).map(toUnits)).toContain(toUnits('0.2'));
    expect(calls.of('submit').length).toBe(0);
    const response = page.waitForResponse((r) => r.url().endsWith('/venue/submit'));
    await send({ page });
    const sent = await response;
    expect(sent.ok()).toBe(true);
    const sold = (await sent.json()).outcome.order;
    expect(sold).toMatchObject({ status: 'filled', side: 'sell', reduceOnly: true });
    expect(toUnits(sold.filled)).toBe(toUnits('0.2'));
    expect((await answer({ page })).result).toBe('accepted');
    await windowsAway(page);
    const held = await positions();
    expect(held).toHaveLength(1);
    expect(toUnits(held[0].size)).toBe(toUnits('0.3'));
    const part = await account(),
      prior = await all();
    expect(toUnits(part.free)).toBeGreaterThan(toUnits(before.free));
    const repeated = await page.request.fetch(sent.request());
    expect(repeated.status()).toBe(200);
    expect((await repeated.json()).outcome.order.venueOrderId).toBe(sold.venueOrderId);
    expect(await all()).toEqual(prior);
    expect(await account()).toEqual(part);
    expect(await positions()).toEqual(held);
    const finish = closeAll(page, market);
    const last = await review(finish);
    expect(last.sends, last.words).toBe(true);
    expect(numbersIn(last.words).map(toUnits)).toContain(toUnits('0.3'));
    await send(finish);
    expect((await answer(finish)).result).toBe('accepted');
    await windowsAway(page);
    expect(await positions()).toEqual([]);
    expect(await read('/open-orders')).toEqual([]);
    const fills = await all();
    const closes = fills.filter((f) => f.side === 'sell');
    expect(closes.reduce((sum, f) => sum + toUnits(f.amount), 0n)).toBe(toUnits('0.5'));
    const gross = closes.reduce((sum, f) => sum + toUnits(f.realisedPnl), 0n);
    expect(gross).toBeGreaterThan(0n);
    const result = await account();
    expect(toUnits(result.free)).toBeGreaterThan(toUnits(part.free));
    await expect.poll(async () => toUnits((await accountShown(page)).free ?? '0'), wait).toBe(toUnits(result.free));
    await reconciled(who, fills, ledger);
    await afterClosing(page, owner, START);
  } finally {
    await mark('3000');
  }
});
