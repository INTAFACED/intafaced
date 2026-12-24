// World: book, restart
import { test, expect } from './journey.mjs';
import { toUnits } from './stack.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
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

const run = nextVenue('markets');
const wait = { timeout: 30_000 };
const contracts = [
  { journey: 'J-derivatives-21', base: 'XAU', size: '0.5', stop: '2550' },
  { journey: 'J-derivatives-27', base: 'XSTK', size: '2', stop: '190' },
];
// The exchange supplies the digits. Prices are positive so halfway rounds up.
function price(exact, tick) {
  const digits = (tick.split('.')[1] ?? '').replace(/0+$/, '').length;
  const unit = 10n ** BigInt(18 - digits);
  return ((toUnits(exact) + unit / 2n) / unit) * unit;
}
async function confirm(action, values) {
  const { sends, words } = await review(action);
  expect(sends, words).toBe(true);
  for (const figure of values) expect(numbersIn(words).map(toUnits), words).toContain(toUnits(figure));
  await send(action);
  const result = await answer(action);
  expect(result.result, result.words).toBe('accepted');
}

// Catches applying bitcoin's leverage choices or price precision to a contract with its own cap and its own tick.
for (const { journey, base, size, stop } of contracts) {
  test(
    journey + ' #2 the ' + base + ' position uses its own cap and shows the exchange’s entry, mark and liquidation price',
    async ({ page }) => {
      test.setTimeout(240_000);
      page.setDefaultTimeout(30_000);
      const market = base + '-PERP';
      if (base === 'XSTK') expect((await testVenue('/test/session', { symbol: market, state: 'open', published: true })).status).toBe(200);
      expect((await testVenue('/test/market-triggers', { symbol: market, sources: ['mark'] })).status).toBe(200);
      const { privateKey, owner } = await wallet(market);
      const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
      const listing = (await read('/markets')).find((m) => m.symbol === market);
      const cap = listing.maxLeverageBps / 10_000;
      expect(cap).toBeGreaterThanOrEqual(5);
      if (base === 'XSTK') expect(listing.session.value.state).toBe('open');
      await openToTrade(page, run.read().listed, privateKey);
      await fillTicket(page, { market, side: 'long', size, stop });
      const leverage = page.getByRole('combobox', { name: 'Leverage', exact: true });
      await expect(leverage.getByRole('option').last()).toHaveText(cap + '×', wait);
      const choices = await leverage.getByRole('option').allTextContents();
      expect(choices.every((word) => /^\d+×$/.test(word) && Number.parseInt(word, 10) <= cap)).toBe(true);
      await leverage.selectOption('5');
      const calls = doorCalls(page);
      await confirm(theTrade(page), [size, stop]);
      const history = async () => (await read('/order-history')).map((x) => x.order).filter((o) => !o.trigger);
      await expect.poll(history, wait).toHaveLength(1);
      const [order] = await history();
      expect(order).toMatchObject({ symbol: market, side: 'buy', status: 'filled' });
      expect(toUnits(order.filled)).toBe(toUnits(size));
      expect(calls.of('submit').filter((c) => Boolean(c.body.signature)).length).toBe(1);
      const positions = await read('/positions');
      expect(positions).toHaveLength(1);
      const [held] = positions;
      expect(held).toMatchObject({ symbol: market, side: 'long', leverageBps: 50_000, marginMode: 'isolated' });
      expect(held.liquidationPrice.known).toBe(true);
      const fills = await read('/fills', { since: new Date(0).toISOString() });
      expect(fills.every((f) => f.symbol === market && f.side === 'buy')).toBe(true);
      expect(fills.reduce((sum, f) => sum + toUnits(f.amount), 0n)).toBe(toUnits(size));
      await windowsAway(page);
      await expect
        .poll(() => positionsShown(page), wait)
        .toMatchObject([{ market, side: 'long', size, entry: held.entryPrice, stop: stop + (base === 'XAU' ? '.0' : '.00') }]);
      const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Edit ' + base + ' exits' }) });
      await expect(row).toContainText('Long 5×', wait);
      const cells = row.getByRole('cell');
      for (const [index, exact] of [
        [3, held.entryPrice],
        [4, held.markPrice],
        [6, held.liquidationPrice.value],
      ]) {
        const cell = cells.nth(index);
        if (index === 3)
          await cell.evaluate((el) => {
            el.textContent = '88.00';
          });
        await expect(cell).toBeVisible(wait);
        await expect
          .poll(async () => {
            const n = numbersIn(await cell.innerText())[0];
            return n === undefined ? null : toUnits(n);
          }, wait)
          .toBe(price(exact, listing.tickSize));
      }
      await confirm(closeAll(page, market), [size]);
      await expect.poll(() => read('/positions'), wait).toEqual([]);
      await expect.poll(() => read('/open-orders'), wait).toEqual([]);
      const summary = await read('/account-summary');
      await windowsAway(page);
      await expect
        .poll(async () => {
          const shown = await accountShown(page);
          return ['free', 'equity'].every((key) => shown[key] !== null && toUnits(shown[key]) === toUnits(summary[key]));
        }, wait)
        .toBe(true);
    },
  );
}
