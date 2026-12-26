import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { DAY, HOUR, SPOT, Trader, UNPRICED } from '../support/trader.js';
import { World } from '../support/world.js';

/**
 * How the first version came to sign wrong files, one test for each way, against the real server. Each was
 * a file that said something false and passed our own check. Now there must be no file at all, or a right one.
 */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const start = (daysAgo: number): string => new Date(at(daysAgo)).toISOString();

beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

async function signs(address: string, from?: string): Promise<boolean> {
  const id = await w.ask(address, from === undefined ? {} : { from });
  const record = await w.finished(id);
  expect(record.failure, w.service.log().slice(-2_000)).toBeNull();
  const { status, bytes } = await w.askFile(id, 'csv');
  return status === 200 && (await w.verify(bytes)).genuine;
}

it('1: a missing deposit and a missing losing trade that cancel out, a while ago', async () => {
  const trader = new Trader('c001')
    .deposit(at(30, 1), '10000')
    .trade(at(25, 5), 'BTC', 'B', '60000', '0.1', { appBps: '5' })
    .trade(at(25, 25), 'BTC', 'A', '60100', '0.1', { appBps: '5' })
    .deposit(at(20, 5), '673.275')
    .trade(at(20, 10), 'BTC', 'B', '60000', '1', { hidden: true, appBps: '10' })
    .trade(at(20, 15), 'BTC', 'A', '59500', '1', { hidden: true, appBps: '10' })
    .trade(at(5, 5), 'BTC', 'B', '60000', '0.1', { appBps: '5' })
    .trade(at(5, 25), 'BTC', 'A', '60100', '0.1', { appBps: '5' });
  trader.ledger.splice(1, 1);
  await w.put(trader.account());
  // To the cent they do cancel out: 500 lost, 53.775 and 119.5 in fees.
  expect(await signs(trader.address)).toBe(false);
});

it('2: a purchase and a sale of coins are missing, and a trade in between says so', async () => {
  const trader = new Trader('c002')
    .deposit(at(30, 1), '10000')
    .trade(at(22, 5), SPOT, 'B', '20', '10', { hidden: true, venueBps: '0' })
    .trade(at(21, 5), SPOT, 'B', '21', '1', { venueBps: '0' })
    .trade(at(20, 5), SPOT, 'A', '20', '10', { hidden: true, venueBps: '0' })
    .trade(at(18, 5), SPOT, 'A', '21', '1', { venueBps: '0' });
  await w.put(trader.account());
  expect(await signs(trader.address)).toBe(false);
});

it('3: a payment of funding is missing, and a later start is asked for', async () => {
  const trader = new Trader('c003').deposit(at(10, 1), '50000').trade(at(9, 5), 'BTC', 'B', '60000', '1');
  const account = trader.account();
  const day = account.funding.findIndex((f) => f.time > at(3));
  const [gone] = account.funding.splice(day, 1);
  expect(Number(gone.delta.usdc)).not.toBe(0);
  await w.put(account);
  expect(await signs(trader.address)).toBe(false);
  // The whole history is judged first, whatever is asked for.
  expect(await signs(trader.address, start(5))).toBe(false);
});

it('4a: an entry of an unknown type brings 10,000 dollars, and a later start is asked for', async () => {
  const trader = new Trader('c004').deposit(at(10, 1), '5000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').strange(at(3, 5), '10000');
  await w.put(trader.account());
  expect(await signs(trader.address)).toBe(false);
  const id = await w.ask(trader.address, { from: start(5) });
  const { result } = await w.finished(id);
  expect((await w.askFile(id, 'csv')).status).toBe(409);
  expect(JSON.stringify(result)).toContain('somethingNew');
});

it('4b: a deposit is missing on an account that once paid for its activation, and a later start is asked for', async () => {
  const build = (hidden: boolean): Trader => {
    const trader = new Trader(hidden ? 'c014' : 'c024')
      .activation(at(10, 1))
      .deposit(at(10, 1), '5000')
      .trade(at(9, 5), 'BTC', 'B', '60000', '0.1')
      .deposit(at(3, 5), '10000');
    if (hidden) trader.ledger.pop();
    return trader;
  };
  const trader = build(true);
  await w.put(trader.account());
  expect(await signs(trader.address)).toBe(false);
  expect(await signs(trader.address, start(5))).toBe(false);
  // With nothing missing the activation does no harm.
  const whole = build(false);
  await w.put(whole.account());
  expect(await signs(whole.address)).toBe(true);
});

it('5: two payouts of the venue with the same empty hash are two', async () => {
  const trader = new Trader('c005')
    .deposit(at(10, 1), '5000')
    .trade(at(9, 5), 'BTC', 'B', '60000', '0.1')
    .reward(at(8, 5), 'vaultDistribution', '100')
    .reward(at(3, 5), 'vaultDistribution', '250');
  await w.put(trader.account());
  await signs(trader.address);
  const stored = await w.sql`SELECT delta->>'usdc' AS usdc FROM ledger_updates WHERE address = ${trader.address} ORDER BY time_ms`;
  expect(stored.map((r) => r.usdc)).toEqual(['5000', '100', '250']);
  // With one of them left out, the money no longer adds up.
  expect(await signs(trader.address, start(5))).toBe(true);
  const short = new Trader('c025')
    .deposit(at(10, 1), '5000')
    .trade(at(9, 5), 'BTC', 'B', '60000', '0.1')
    .reward(at(8, 5), 'vaultDistribution', '100')
    .reward(at(3, 5), 'vaultDistribution', '250');
  short.ledger.pop();
  await w.put(short.account());
  expect(await signs(short.address)).toBe(false);
});

/** What a spreadsheet makes of a line: its cells, without the quotes around them. */
const cellsOf = (line: string): string[] =>
  [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(([, cell = '']) =>
    cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell,
  );

it('6: text from the venue is never a formula in the CSV, not even in the lines on top', async () => {
  const trader = new Trader('c006').deposit(at(10, 1), '5000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').strange(at(3, 5), '0');
  const account = trader.account();
  account.ledger[1].delta.type = 'x,=HYPERLINK("http://evil.test","click")';
  account.fills[0].dir = '\n=1+1';
  await w.put(account);
  const id = await w.ask(trader.address);
  await w.finished(id);
  let { status, bytes } = await w.askFile(id, 'csv');
  if (status !== 200) ({ status, bytes } = await w.askFile(id, 'csv', 'unsigned-overview'));
  expect(status).toBe(200);
  const text = bytes.toString('utf8');
  expect(text).toContain('HYPERLINK');
  expect(text).toContain('=1+1');
  // A cell can hold a line break, so quoted parts are put together first.
  const lines = text.replaceAll(/"(?:[^"]|"")*"/g, (quoted) => quoted.replaceAll('\n', '\u2028')).split('\n');
  for (const cell of lines.flatMap(cellsOf)) expect(cell, cell).not.toMatch(/^[\s\u2028]*[=+@]/);
});

it('10: a result of 1,000 in a coin without a price is no rounding', async () => {
  const build = (name: string): Trader =>
    new Trader(name)
      .deposit(at(10, 1), '5000')
      .trade(at(9, 5), UNPRICED, 'B', '100', '1', { venueBps: '0' })
      .trade(at(9, 15), UNPRICED, 'A', '100', '1', { venueBps: '0' });
  const account = build('c010').account();
  account.fills[1].closedPnl = '1000';
  await w.put(account);
  const id = await w.ask(account.address);
  const { result } = await w.finished(id);
  expect(result!.checks.filter((c) => c.outcome === 'failed').map((c) => c.name)).toContain('results');
  expect((await w.askFile(id, 'csv')).status).toBe(409);
});

it('10b: coins without a price are listed by number, and nobody loses a file over them', async () => {
  const trader = new Trader('c016').deposit(at(10, 1), '5000').receive(at(9, 5), 'NOPRICE', '5', '0.0');
  await w.put(trader.account());
  const r = await w.result(trader.address);
  expect(r.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
  expect(r.totals.accounts.map(({ coin, end }) => [coin, end])).toEqual([
    ['USDC', '5000'],
    ['NOPRICE', '5'],
  ]);
  expect((await w.askFile(r.id, 'csv')).status).toBe(200);
});

it('12: a day with one sum for all its funding gives no room to hide a trade', async () => {
  const build = (side: 'B' | 'A', size: string): Trader => {
    const close = side === 'B' ? 'A' : 'B';
    const trader = new Trader('c012')
      .deposit(at(40, 1), '100000')
      .trade(at(30, 5), 'BTC', 'B', '60000', '0.01')
      .trade(at(30, 15), 'BTC', 'A', '60010', '0.01')
      // A large position for some hours, and flat again before the end of that day.
      .trade(at(20, 30), 'BTC', side, '60000', size)
      .trade(at(20, 30) + 6 * HOUR, 'BTC', close, '60000', size)
      .point(at(20, 1_200))
      .trade(at(18, 5), 'BTC', 'B', '60000', '0.1', { hidden: true })
      .trade(at(18, 15), 'BTC', 'A', '59150', '0.1', { hidden: true });
    for (let day = 17; day > 0; day--)
      trader.trade(at(day, 5), 'BTC', 'B', '60000', '0.01').trade(at(day, 15), 'BTC', 'A', '60010', '0.01');
    return trader;
  };
  // About 60 dollars paid in funding, whatever the rates of that day were.
  const paid = (side: 'B' | 'A'): number => Number(build(side, '1').account().funding[0].delta.usdc);
  const side = paid('B') < 0 ? 'B' : 'A';
  const trader = build(side, (-60 / paid(side)).toFixed(3));
  const account = trader.account();
  // The venue no longer has the first trade, and gives the value of the account only for the day of the funding.
  account.fills.shift();
  const only = (points: [number, string][]): [number, string][] => points.filter(([t]) => t === at(20, 1_200));
  account.portfolio = account.portfolio.map(([span, p]) => [
    span,
    { ...p, accountValueHistory: only(p.accountValueHistory), pnlHistory: only(p.pnlHistory) },
  ]);
  await w.put(account);
  expect(await signs(trader.address)).toBe(false);
});

it('what is not signed cannot be taken for what is', async () => {
  const trader = new Trader('c013').deposit(at(10, 1), '5000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').strange(at(3, 5), '10000');
  await w.put(trader.account());
  const r = await w.result(trader.address);
  expect(r).toMatchObject({ signable: false, files: [], noFile: { code: 'trader_record.not_signable' } });
  expect(r.says).toMatch(/NOT SIGNED/);
  expect((await w.askFile(r.id, 'pdf')).status).toBe(409);
  const csv = await w.askFile(r.id, 'csv', 'unsigned-overview');
  const pdf = await w.askFile(r.id, 'pdf', 'unsigned-overview');
  for (const file of [csv, pdf]) expect(await w.verify(file.bytes)).toMatchObject({ genuine: false, code: 'no_signature' });
  // Every row and every page says it, also when one is taken out on its own.
  const rows = csv.bytes
    .toString('utf8')
    .trim()
    .split('\n')
    .filter((line) => !/^"?#/.test(line) && line !== '')
    .slice(1);
  expect(rows.length).toBeGreaterThan(5);
  for (const row of rows) expect(row).toMatch(/^NOT SIGNED,/);
  const pages = [...pdf.bytes.toString('latin1').matchAll(/\/Length (\d+) [^\n]*\nstream\n/g)].map((m) =>
    inflateSync(pdf.bytes.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1'),
  );
  for (const page of pages) expect(page.match(/NOT SIGNED/g)!.length).toBeGreaterThanOrEqual(3);
  // A signed record has no overview, so nobody gets the wrong one.
  const good = new Trader('c015').deposit(at(10, 1), '5000');
  await w.put(good.account());
  const signed = await w.result(good.address);
  expect(signed.signable).toBe(true);
  expect((await w.askFile(signed.id, 'csv', 'unsigned-overview')).status).toBe(404);
});
