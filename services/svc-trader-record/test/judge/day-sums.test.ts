import { expect, it } from 'vitest';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { signedBy } from '../../src/files/signed-by.js';
import { assess } from '../support/assess.js';
import { readCsv, readPdf } from '../support/read-back.js';
import { DAY, HOUR, Trader } from '../support/trader.js';
import { compare } from '../support/truth.js';

/** After about a week the venue gives the funding of a day as one sum. It is right at the end of that day, and not before. */
const today = Math.floor(Date.now() / DAY) * DAY;
const SAYS =
  'Hyperliquid gives older funding as one sum per day and market. In the rows it stands at the end of the day, so the balance after a trade or a transfer earlier that day does not have it in yet.';
const by = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0123456789abcdef' }, 'https://record.example');
/** Holds a position over two midnights, `daysAgo` and after, and closes it in the afternoon. */
const holder = (seed: string, daysAgo: number): Trader =>
  new Trader(seed)
    .deposit(today - (daysAgo + 1) * DAY, '10000')
    .trade(today - daysAgo * DAY + 9.5 * HOUR, 'BTC', 'B', '60000', '0.1')
    .trade(today - (daysAgo - 1) * DAY + 15.2 * HOUR, 'BTC', 'A', '60500', '0.1');
async function filesOf(trader: Trader, signed = true) {
  const { result, rows } = await assess(trader.account(), null);
  const full = { ...result, events: rows.length };
  const who = signed ? by : null;
  return {
    result,
    rows,
    csv: csvOf(trader.address, { result: full, rows, by: who }).toString(),
    pdf: pdfOf(trader.address, { result: full, rows, csvSha256: signed ? 'f'.repeat(64) : null, by: who }),
  };
}

it('the balance after a trade lacks the funding of that day, the one at its end has it, and the file says so', async () => {
  const trader = holder('da51', 12);
  const { result, rows, csv, pdf } = await filesOf(trader);
  expect(result.signable).toBe(true);
  expect(compare({ result, rows }, trader)).toEqual({ wrong: [], stated: [] });
  expect(rows.map((r) => r.type)).toEqual(['deposit', 'trade', 'funding', 'trade', 'funding']);
  // What really was there after the closing trade had 16 hours of funding in it. Ours has them at the end of the day.
  const closing = trader.truth.findLast((e) => e.kind === 'trade')!;
  expect(Number(closing.wallet) / 1e12 - Number(rows[3]!.balanceAfter)).toBeCloseTo(Number(rows[4]!.funding), 6);
  expect(Number(rows[4]!.balanceAfter)).toBeCloseTo(Number(closing.wallet) / 1e12, 6);

  // On the page among the notes. In the files once, right above the rows.
  expect(result.notes).toContain(SAYS);
  const lines = csv.split('\n');
  expect(lines[lines.findIndex((line) => line.startsWith('row,')) - 1]).toBe(`"# ${SAYS}"`);
  expect(csv.split(SAYS)).toHaveLength(2);
  expect(readCsv(csv).rows).toHaveLength(5);
  const printed = readPdf(pdf);
  const all = printed.pages!.flat();
  const at = all.indexOf('All 5 rows');
  expect(all.slice(at + 1).join(' ')).toBe(SAYS);
  expect(all.join(' ').split(SAYS)).toHaveLength(2);
  expect(printed.lone).toEqual([]);
});

it('it is not there when every hour has a row of its own, and an overview has no balances to speak of', async () => {
  const hourly = await filesOf(holder('da52', 4));
  expect(hourly.rows.filter((r) => r.type === 'funding').length).toBeGreaterThan(20);
  for (const text of [hourly.csv, hourly.result.notes.join(' ')]) expect(text).not.toContain('one sum per day');

  const trader = holder('da53', 12).strange(today - 2 * DAY, '1');
  const overview = await filesOf(trader, false);
  expect(overview.result.signable).toBe(false);
  expect(overview.rows.every((r) => r.balanceAfter === null)).toBe(true);
  expect(overview.csv).toContain('Hyperliquid gives older funding as one sum per day and market.');
  expect(overview.csv).not.toContain('does not have it in yet');
});
