// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { afterClosing } from './next-balances.mjs';
import { venueRecord } from './venue.mjs';
import {
  openToTrade,
  theTrade,
  fillTicket,
  positionsShown,
  closeHalf,
  closeAll,
  review,
  send,
  answer,
  readyToTrade,
} from './next-front.mjs';
const run = nextVenue('practice-samples');
const scale = 10n ** 18n;
function units(value) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(18, '0'));
}
for (const seed of [100, 287, 522]) {
  test('a whole TEST day across the desk and both Homes, sample ' + seed, async ({ page }) => {
    test.setTimeout(340000);
    const buy = seed % 2 === 0,
      btc = seed % 3 !== 1;
    const market = btc ? 'BTC-PERP' : 'ETH-PERP';
    const size = btc ? (seed % 5 ? '0.008' : '0.012') : seed % 5 ? '0.12' : '0.24';
    const stop = btc ? (buy ? '57500' : '62500') : buy ? '2850' : '3150';
    const side = buy ? 'long' : 'short';
    const { privateKey, owner } = await wallet(market);
    const read = async (path, more) => (await venueRecord(owner, path, more)).value;
    const fills = () => read('/fills', { since: new Date(0).toISOString() });
    const count = async () => (await read('/order-history')).filter(({ order }) => !order.trigger).length;
    await openToTrade(page, run.read().listed, privateKey);
    await page.evaluate(() => {
      window.phrases = [];
      const watch = new MutationObserver(() => {
        const text = document.querySelector('dialog.review')?.innerText;
        if (text && /(?:BTC|ETH) is closed/i.test(text)) window.phrases.push('closed');
      });
      watch.observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    async function act(button, n) {
      const r = await review(button);
      expect(r.sends, r.words).toBe(true);
      expect(await count()).toBe(n - 1);
      if (n === 1) expect(r.words).not.toMatch(/lose at most|maximum loss|most you can lose/i);
      await send(button);
      const out = await answer(button);
      expect(out.result, out.words).toBe('accepted');
      await expect.poll(count, { timeout: 30000 }).toBe(n);
      await expect.poll(async () => (await fills()).length, { timeout: 30000 }).toBeGreaterThanOrEqual(n);
    }
    async function check(sizeNow) {
      const records = await fills();
      const qty = records.reduce((n, x) => n + (x.side === 'buy' ? 1n : -1n) * units(x.amount), 0n);
      expect(qty).toBe((buy ? 1n : -1n) * sizeNow);
      const stops = (await read('/open-orders')).filter((o) => o.reduceOnly && o.trigger?.role === 'stop_loss' && !o.waitsForEntry);
      if (sizeNow === 0n) {
        expect(stops).toHaveLength(0);
        expect(await read('/positions')).toHaveLength(0);
        return;
      }
      expect(stops).toHaveLength(1);
      expect(units(stops[0].trigger.price)).toBe(units(stop));
      expect(stops[0].side).toBe(buy ? 'sell' : 'buy');
      expect(units(stops[0].remaining)).toBeGreaterThanOrEqual(sizeNow);
      await expect
        .poll(
          async () => {
            const rows = await positionsShown(page);
            if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]?.entry || !rows[0]?.size || !rows[0]?.stop) return null;
            const row = rows[0];
            return [row.market, row.side, units(row.size), units(row.entry), units(row.stop)];
          },
          { timeout: 30000 },
        )
        .toEqual([market, side, sizeNow, units(records[0].price), units(stop)]);
    }
    await fillTicket(page, { market, side, size, stop });
    await act(theTrade(page), 1);
    await check(units(size));
    expect(await page.evaluate(() => window.phrases)).toEqual([]);
    if (seed % 2 === 0) {
      await page.reload();
      await readyToTrade(page);
      await check(units(size));
    }
    await act(closeHalf(page, market), 2);
    await check(units(size) / 2n);
    await act(closeAll(page, market), 3);
    await check(0n);
    await expect.poll(() => positionsShown(page), { timeout: 30000 }).toBe('none');
    const net = (await fills()).reduce(
      (n, x) => n + ((x.side === 'sell' ? 1n : -1n) * units(x.amount) * units(x.price)) / scale - units(x.venueFee) - units(x.builderFee),
      0n,
    );
    expect(units((await read('/account-summary')).equity)).toBe(units(START) + net);
    await afterClosing(page, owner, START);
    await page.setViewportSize({ width: 393, height: 852 });
    await afterClosing(page, owner, START, true);
    expect(await count()).toBe(3);
  });
}
