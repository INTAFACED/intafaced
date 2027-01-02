// World: book, restart
import { test, expect } from './journey.mjs';
import { workerApproverSessions } from './worker-approvers.mjs';
import { toUnits } from './stack.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { ledgerView, doorCalls } from './venue-door.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import {
  accountShown,
  answer,
  closeAll,
  fillTicket,
  marginPanel,
  numbersIn,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  ticketLeverage,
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

async function historyRows(page, who, base, fills, ledger) {
  const issued = fills.filter((f) => f.realisedPnl !== null);
  expect(issued.length).toBeGreaterThan(0);
  expect(issued.every((f) => f.side === 'sell')).toBe(true);
  // The desk follows its person, so the one of the contract before has this box already.
  const list = page.getByRole('button', { name: 'Fills', exact: true });
  if (!(await list.count())) {
    await page.getByRole('button', { name: 'Add a box', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Add a box' })
      .getByRole('button', { name: /^History\b/ })
      .click();
  }
  await list.click();
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Realized PnL', exact: true }) });
  const rows = table.getByRole('row').filter({ has: page.getByRole('cell') });
  await expect(rows).toHaveCount(fills.length, wait);
  const cash = (n, signed = false) => {
    const cent = toUnits('0.01');
    const cents = ((n < 0n ? -n : n) + cent / 2n) / cent;
    const sign = cents === 0n ? '' : n < 0n ? '−' : signed ? '+' : '';
    return sign + '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
  };
  // A fee under a dime stands with more digits than cents, so that two cents and none never read the same.
  const paid = (n) => {
    if (n === 0n || n >= toUnits('0.1')) return cash(n);
    const digits = n >= toUnits('0.001') ? 4 : 6;
    const unit = 10n ** BigInt(18 - digits);
    const part = String((n + unit / 2n) / unit).padStart(digits, '0');
    return '$0.' + part.replace(/0+$/, '').padEnd(2, '0');
  };
  const expected = fills
    .map((f) => [
      f.side,
      toUnits(f.amount),
      toUnits(f.price),
      paid(toUnits(f.venueFee) + toUnits(f.builderFee)),
      f.realisedPnl === null ? 'Entry' : cash(toUnits(f.realisedPnl), true),
    ])
    .sort();
  await expect
    .poll(async () => {
      const shown = await rows.evaluateAll((list) => list.map((row) => Array.from(row.cells, (c) => c.innerText)));
      return shown
        .map(([name, side, size, price, fee, realised]) => [
          name.includes(base) ? side.split(' ').at(-1).toLowerCase() : name,
          toUnits(numbersIn(size)[0]),
          toUnits(numbersIn(price)[0]),
          fee,
          realised,
        ])
        .sort();
    }, wait)
    .toEqual(expected);
  await page.getByRole('button', { name: 'Closed trades', exact: true }).click();
  const record = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Play back ' + base + ' long', exact: true }) });
  const pnl = fills.reduce((sum, f) => sum + toUnits(f.realisedPnl ?? '0') - toUnits(f.venueFee) - toUnits(f.builderFee), 0n);
  const volume = issued.reduce((sum, f) => sum + toUnits(f.amount), 0n);
  await expect(record).toHaveCount(1, wait);
  // Heading and cell are read in one go: a column can join the table once the exchange has answered.
  const under = (head) =>
    record.evaluate((row, name) => {
      const at = Array.from(row.closest('table').tHead.rows[0].cells, (c) => c.innerText.trim()).indexOf(name);
      return at < 0 ? 'no column ' + name : row.cells[at].textContent.trim();
    }, head);
  await expect.poll(async () => toUnits(await under('Size')), wait).toBe(volume);
  await expect.poll(() => under('PnL'), wait).toBe(cash(pnl, true));
  await expect.poll(() => under('Closed by'), wait).toBe('by hand');
  const { ctx, sessions } = await workerApproverSessions();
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
// Catches a closing fee dropping off the statement or being posted a second time.
// Catches applying bitcoin's leverage choices or price precision to a contract with its own cap and its own tick.
for (const { journey, base, size, stop } of contracts) {
  test(
    journey + ' #2 the ' + base + ' position uses its own cap and shows the exchange’s entry, mark and liquidation price',
    async ({ page }) => {
      test.setTimeout(240_000);
      page.setDefaultTimeout(30_000);
      // Room for every column: a list under 740 wide leaves out the entry, and under 640 the liquidation price.
      await page.setViewportSize({ width: 1720, height: 1080 });
      const market = base + '-PERP';
      if (base === 'XSTK') expect((await testVenue('/test/session', { symbol: market, state: 'open', published: true })).status).toBe(200);
      expect((await testVenue('/test/market-triggers', { symbol: market, sources: ['mark'] })).status).toBe(200);
      const { privateKey, owner } = await wallet(market);
      const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
      const listing = (await read('/markets')).find((m) => m.symbol === market);
      const cap = listing.maxLeverageBps / 10_000;
      expect(cap).toBeGreaterThanOrEqual(5);
      if (base === 'XSTK') expect(listing.session.value.state).toBe('open');
      const who = run.read().listed;
      const ledger = await ledgerView(who);
      await openToTrade(page, who, privateKey);
      await fillTicket(page, { market, side: 'long', size, stop });
      const leverage = await marginPanel(page);
      await expect(leverage.getByText('max ' + cap + '×', { exact: true })).toBeVisible(wait);
      const choices = await leverage.getByRole('group', { name: 'Quick leverage' }).getByRole('button').allTextContents();
      expect(choices.length).toBeGreaterThan(0);
      expect(choices.every((word) => /^\d+×$/.test(word) && Number.parseInt(word, 10) <= cap)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(leverage).toBeHidden();
      await ticketLeverage(page, '5');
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
      // By its heading: how many columns there are depends on how wide this person's list of positions is.
      const headings = page.getByRole('table').filter({ has: row }).getByRole('columnheader');
      for (const [heading, exact] of [
        ['Entry', held.entryPrice],
        ['Mark', held.markPrice],
        ['Liquidation', held.liquidationPrice.value],
      ]) {
        const index = (await headings.allInnerTexts()).findIndex((text) => text.trim() === heading);
        expect(index, `the column ${heading}`).toBeGreaterThan(0);
        const cell = row.getByRole('cell').nth(index);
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
      await historyRows(page, who, base, await read('/fills', { since: new Date(0).toISOString() }), ledger);
    },
  );
}
