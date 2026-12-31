/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { describe, expect, it, vi } from 'vitest';
import { DOLLARS, PERPS_AND_COINS, ROUNDING, tablesOf } from '../../src/domain/tables.js';
import { pdfOf } from '../../src/files/pdf.js';
import { signedBy } from '../../src/files/signed-by.js';
import { summary } from '../../src/files/summary.js';
import { Stakes } from '../../src/store/load.js';
import { DayPrices, Lookups } from '../../src/venue/proofs.js';
import { assess, type Assessed } from '../support/assess.js';
import { finished, Page, serving } from '../support/page.js';
import { pdfText, readPdf } from '../support/read-back.js';
import { DAY, HOUR, num, SPOT, str, Trader, UNPRICED, ZEROS } from '../support/trader.js';
import { checkPrinted, compare } from '../support/truth.js';

/** What page one says, and what one answer alone may decide. What needs a server is in `test/e2e/gaps.test.ts`. */
const BY = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0123456789abcdef' }, 'http://127.0.0.1');
// One fixed moment, far from a full hour. In the first moments of an hour its funding is due and not yet listed, and then no record fits.
vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T12:30:00Z') });
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const open = (r: Assessed): string[] => r.verdict.checks.filter((c) => c.outcome !== 'passed').map((c) => c.name);
const plain = (seed: string): Trader =>
  new Trader(seed).deposit(at(20, 1), '10000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').trade(at(8, 5), 'BTC', 'A', '60100', '0.1');
async function right(trader: Trader, forgotten: [number, number] = [0, 0]): Promise<Assessed> {
  const r = await assess(trader.account(), null);
  expect(open(r)).toEqual([]);
  expect(compare(r, trader, undefined, undefined, true, forgotten)).toEqual({ wrong: [], stated: [] });
  return r;
}
/** Somebody whose oldest trade the venue has forgotten, so that the record starts at the point of day 20. */
const older = (seed: string, before: (trader: Trader) => void = () => undefined): Trader => {
  const trader = new Trader(seed)
    .deposit(at(40, 1), '100000')
    .trade(at(39, 5), 'BTC', 'B', '60000', '0.1')
    .trade(at(38, 5), 'BTC', 'A', '60100', '0.1');
  before(trader);
  return trader.point(at(20, 5)).trade(at(10, 5), 'BTC', 'B', '60000', '0.1').trade(at(9, 5), 'BTC', 'A', '60100', '0.1').point(at(2, 5));
};
const tableOf = (r: Assessed, title: string) => r.result.tables.find((t) => t.title.startsWith(title));

describe('1: money that left and came back', () => {
  it('page one names no date before which it could be missing, however much the explorer has', async () => {
    const trader = plain('6101').trade(at(7, 5), SPOT, 'B', '50', '100').subAccountCoins(at(6, 5), '40', '2000', true);
    // Right after it: at some times of the day a value that the exchange publishes would fall between the two, and show what is missing.
    trader.subAccountCoins(at(6, 5) + 1, '40', '2000', false);
    const account = trader.account();
    account.ledger = account.ledger.filter((l) => l.delta.type !== 'spotTransfer');
    // A list as full as the explorer keeps them, and nothing in it from before a day ago.
    account.signed = Array.from({ length: 300 }, (_, i) => ({
      time: at(1) - i * 1_000,
      hash: `0x${(i + 1).toString(16).padStart(64, '0')}`,
      user: account.address,
      error: null,
      action: { type: 'noop' },
    }));
    const r = await assess(account, null);
    expect(open(r)).toEqual([]);
    const pairs = r.result.statement.find((s) => s.startsWith('The gap we cannot see'))!;
    expect(pairs).toMatch(
      /^The gap we cannot see: if money or coins went out and the same amount came back, or the other way round, and Hyperliquid lists neither/,
    );
    expect(pairs).not.toMatch(/\d{4}/);
  });
  it('coins to a sub-account that the address signed for, and that the list lacks: no record', async () => {
    const make = (): Trader =>
      plain('6102')
        .trade(at(7, 5), SPOT, 'B', '50', '100')
        .subAccountCoins(at(6, 5), '40', '2000', true)
        .subAccountCoins(at(6, 9), '40', '2000', false);
    await right(make());
    const account = make().account();
    account.ledger = account.ledger.filter((l) => l.delta.type !== 'spotTransfer');
    expect(open(await assess(account, null))).toContain('transfers');
  });
});

describe('2: a start that is not the first deposit rests on which coins are there now', () => {
  const start = async (change: (balances: any[]) => any[]): Promise<Assessed> => {
    const account = older('6201').account();
    account.fills.shift();
    account.state.spotState.balances = change(account.state.spotState.balances);
    return assess(account, null);
  };
  it('they are named also when they fit, and none are named when it starts at nothing', async () => {
    expect((await start((b) => b)).verdict).toMatchObject({ signable: true, coins: '[]', completeness: 'complete_from' });
    expect((await right(plain('6202'))).verdict.coins).toBeNull();
  });
});

it('7: crumbs that the venue sold before the start make the dollars at the start uncertain as well, and page one says so', async () => {
  const trader = plain('6701').trade(at(7, 5), SPOT, 'B', '20', '0.04').dust(at(6)).trade(at(4, 5), 'BTC', 'B', '60000', '0.1');
  const r = await assess(trader.account(), at(5));
  expect(open(r)).toEqual([]);
  expect(r.result.completeness).toBe('complete_from');
  expect(compare(r, trader).wrong).toEqual([]);
  expect(r.result.statement.join(' ')).toContain('The dollars at the start and at the end could be off by up to $0.01');
});

describe('8: the overview says what a sum leaves out', () => {
  // The made-up exchange draws its funding from the date, and that decides whether the lines, each cut to cents, add up by themselves. So
  // these two days are fixed: on the first they do, and on the second they lack a cent, which has to have a line of its own.
  it.each([
    ['2026-12-26', []],
    ['2026-12-27', [ROUNDING]],
  ])('a perp paid in another coin is in no sum of dollars, and a coin without a price is named (%s)', async (date, rounding) => {
    const midnight = Date.parse(date);
    const on = (daysAgo: number, minutes: number): number => midnight - daysAgo * DAY + minutes * 60_000;
    const trader = new Trader('6801', midnight + 12 * HOUR)
      .deposit(on(20, 1), '10000')
      .trade(on(9, 5), 'BTC', 'B', '60000', '0.1')
      .trade(on(8, 5), 'BTC', 'A', '60100', '0.1')
      .trade(on(6, 5), SPOT, 'B', '20', '10')
      .receive(on(6, 6), 'JUNK', '7', '0.0', 'spotTransfer')
      .trade(on(5, 5), 'ETH', 'B', '3000', '1')
      .trade(on(4, 5), UNPRICED, 'B', '100', '1');
    const r = await assess(trader.account(), null);
    expect(r.result.signable).toBe(false);
    const perps = tableOf(r, 'Result of perps, in USDC')!;
    expect(perps.rows.map((row) => row.says)).toEqual([
      'The result after everything',
      'Closed trades, before funding and fees',
      'Funding',
      "Hyperliquid's fees",
      'Open at the end: ETH',
      ...rounding,
    ]);
    const [together, ...parts] = perps.rows.map((row) => Math.round(Number(row.amount) * 100));
    expect(together).toBe(parts.reduce((sum, part) => sum + part, 0));
    expect(tableOf(r, 'Perps paid in another coin than USDC. In no sum above')!.rows.map((row) => row.says)).toEqual([
      'Open at the end: unp:GOLD',
    ]);
    const estimate = tableOf(r, 'An estimate that nobody checked')!;
    expect(estimate.rows.at(-1)!.more).toMatch(/^without .*JUNK.*, for lack of a price$/);
    expect(estimate.note).toBe(PERPS_AND_COINS);
  });
  it('a position without a last price is named in the sum that lacks it', async () => {
    const trader = plain('6802').trade(at(5, 5), 'ETH', 'B', '3000', '1').strange(at(3), '1');
    const r = await assess(trader.account(), null, undefined, (request, whole) =>
      request.type === 'candleSnapshot' && request.req.coin === 'ETH' ? [] : whole,
    );
    expect(tableOf(r, 'Result of perps, in USDC')!.rows[0]).toMatchObject({
      says: 'The result after everything',
      more: 'without ETH, for lack of a last price',
    });
  });
});

describe('9: a staking row that only some answers have', () => {
  const row = (t: number, amount: string, into = true) => ({ t, amount: num(amount), into });
  it('counts and is open, until a second answer some minutes later lacks it too', () => {
    let now = 0;
    const stakes = new Stakes(1_000, () => now);
    stakes.take([row(1, '5'), row(2, '7')]);
    expect(stakes.isOpen).toBe(false);
    stakes.take([row(2, '7')]);
    expect([stakes.isOpen, stakes.all.length]).toEqual([true, 2]);
    now = 500;
    stakes.take([row(2, '7')]);
    expect([stakes.isOpen, stakes.all.length]).toEqual([true, 2]);
    now = 1_000;
    stakes.take([row(2, '7')]);
    expect([stakes.isOpen, stakes.all]).toEqual([false, [row(2, '7')]]);
  });
  it('is settled again when an answer has it, and two that are alike stay two', () => {
    let now = 0;
    const stakes = new Stakes(1_000, () => now);
    stakes.take([row(1, '5'), row(1, '5')]);
    stakes.take([row(1, '5')]);
    expect(stakes.isOpen).toBe(true);
    now = 5_000;
    stakes.take([row(1, '5'), row(1, '5')]);
    expect([stakes.isOpen, stakes.all.length]).toEqual([false, 2]);
  });
});

describe('10: staking of long ago that the list of entries lacks', () => {
  const staked = (trader: Trader) => {
    const account = trader.account();
    account.stakes.unshift({ time: at(300, 5), hash: `0x${'8'.repeat(64)}`, delta: { cDeposit: { amount: '12.5' } } });
    account.stakes.unshift({ time: at(290, 5), hash: ZEROS, delta: { withdrawal: { amount: '12.5', phase: 'finalized' } } });
    return account;
  };
  it('a record begins after it, and nothing before that matters', async () => {
    const trader = older('6a01');
    const account = trader.account();
    account.stakes.unshift({ time: at(300, 5), hash: `0x${'8'.repeat(64)}`, delta: { cDeposit: { amount: '12.5' } } });
    const r = await assess(account, null);
    expect(open(r)).toEqual([]);
    expect(r.result.completeness).toBe('complete_from');
    expect(compare(r, trader).wrong).toEqual([]);
  });
  it('a start that lies too close to now is not confirmed yet, and the sentence says when it will do', async () => {
    const r = await assess(staked(plain('6a02')), null);
    expect(r.result.completeness).toBe('not_confirmed');
    expect(r.result.says).toMatch(
      /this one can only start on \d+ \w+ 20\d\d, 00:00 \(UTC\)\. Ask again after \d+ \w+ 20\d\d, 01:00 \(UTC\)\.$/,
    );
  });
  it('without a moment to begin at it is not confirmed, and the sentence helps', async () => {
    // There was always something open, so every value the venue published has a price in it.
    const account = staked(new Trader('6a03').deposit(at(20, 1), '10000').trade(at(20, 2), 'BTC', 'B', '60000', '0.1'));
    const r = await assess(account, null);
    expect(r.result.completeness).toBe('not_confirmed');
    expect(r.result.says).toContain('12.5 coins went into staking on ');
    expect(r.result.says).toContain('That is not your mistake.');
    expect(r.result.says).toContain('A record can begin after it');
  });
});

describe('11: coins held against a perp', () => {
  const says = (r: Assessed): boolean => r.result.statement.includes(PERPS_AND_COINS);
  it('page one speaks of it when there were both, and only then', async () => {
    expect(says(await right(plain('6b01').trade(at(7, 5), SPOT, 'B', '20', '10')))).toBe(true);
    expect(says(await right(plain('6b02')))).toBe(false);
    expect(says(await right(new Trader('6b03').deposit(at(9, 1), '1000').trade(at(7, 5), SPOT, 'B', '20', '10')))).toBe(false);
  });
  it('word for word', () => {
    expect(PERPS_AND_COINS).toBe(
      "The result of perps doesn't include what coins gained or lost. Somebody who held coins against a perp can show a loss here without having lost money.",
    );
  });
});

it('no heading of a PDF stands alone at the end of a page, however long what is above it', async () => {
  const trader = plain('6c01').trade(at(7, 5), SPOT, 'B', '20', '10').trade(at(6, 5), 'ETH', 'B', '3000', '1');
  const { result, rows } = await right(trader);
  const key = BY;
  const lone = new Set<string>();
  // Notes push the rest down line by line, over more than a whole page.
  for (let more = 0; more < 75; more++) {
    const longer = { ...result, notes: [...result.notes, ...Array.from({ length: more }, (_, i) => `Line ${i}.`)], events: rows.length };
    for (const heading of readPdf(pdfOf(trader.address, { result: longer, rows, csvSha256: 'f'.repeat(64), by: key })).lone)
      lone.add(heading);
    const apps = Array.from({ length: more }, (_, i) => ({ address: null, name: `App ${i}`, source: null, trades: 1, fees: '1' }));
    for (const heading of readPdf(
      pdfOf(trader.address, { result: { ...longer, notes: [], apps }, rows, csvSha256: 'f'.repeat(64), by: key }),
    ).lone)
      lone.add(heading);
  }
  expect([...lone]).toEqual([]);
});

describe('whoever reads no further than the dollar account learns what else was there', () => {
  const key = BY;
  const printed = (r: Assessed, more: Partial<Assessed['result']> = {}) =>
    readPdf(
      pdfOf('0x', {
        result: { ...r.result, ...more, events: r.rows.length },
        rows: r.rows,
        csvSha256: r.result.signable ? 'f'.repeat(64) : null,
        by: r.result.signable ? key : null,
      }),
    );
  const note = (r: Assessed): string | null => tableOf(r, DOLLARS)!.note;
  it('coins and an open perp, word for word, and nothing when there is nothing', async () => {
    const one = await right(plain('6d01').trade(at(7, 5), SPOT, 'B', '20', '10').trade(at(6, 5), 'ETH', 'B', '3000', '1'));
    expect(note(one)).toBe(
      'At the end there were also 9.993 HYPE and 1 open perp position. They are not in the dollars above. See above and below.',
    );
    expect(checkPrinted(printed(one), one.result)).toEqual([]);
    const perp = await right(plain('6d02').trade(at(6, 5), 'ETH', 'B', '3000', '1'));
    expect(note(perp)).toBe('At the end there was also 1 open perp position. It is not in the dollars above. See above.');
    expect(note(await right(plain('6d03')))).toBeNull();
    // Bought and sold again: there were coins, and at the end there are none.
    const gone = plain('6d04').trade(at(7, 5), SPOT, 'B', '20', '10');
    expect(note(await right(gone.send(at(6, 5), 'HYPE', str(gone.hype()), '199.00')))).toBeNull();
  });
  it('a record that starts later says it for the start as well', async () => {
    const trader = plain('6d05')
      .trade(at(7, 5), SPOT, 'B', '20', '10')
      .trade(at(7, 6), 'ETH', 'B', '3000', '1')
      .trade(at(3, 5), 'ETH', 'A', '3000', '1');
    const r = await assess(trader.account(), at(5));
    expect(open(r)).toEqual([]);
    expect(compare(r, trader).wrong).toEqual([]);
    expect(note(r)).toBe(
      'At the start there were also 9.993 HYPE and 1 open perp position. They are not in the dollars above. See below. ' +
        'At the end there were also 9.993 HYPE. They are not in the dollars above. See below.',
    );
    expect(checkPrinted(printed(r), r.result)).toEqual([]);
  });
  /** The same record with more coins in it than the made-up exchange has. */
  const withCoins = (r: Assessed, n: number): Partial<Assessed['result']> => {
    const coins = Array.from({ length: n }, (_, i) => ({
      coin: `COIN${i}`,
      start: '0',
      lines: [{ line: 'paid_in' as const, says: 'Received', amount: '5' }],
      end: '5',
    }));
    const totals = { ...r.result.totals, accounts: [r.result.totals.accounts[0]!, ...coins] };
    return {
      totals,
      tables: tablesOf({ totals, opening: null }, { from: r.result.from, to: r.result.to, fundingOffBy: null, hasPerps: true }),
    };
  };
  it('three coins by name, and how many others', async () => {
    const r = await right(plain('6d06'));
    const says = (n: number) =>
      withCoins(r, n)
        .tables!.find((t) => t.title === DOLLARS)!
        .note!.split('. ')[0];
    expect(says(1)).toBe('At the end there were also 5 COIN0');
    expect(says(3)).toBe('At the end there were also 5 COIN0, 5 COIN1 and 5 COIN2');
    expect(says(4)).toBe('At the end there were also 5 COIN0, 5 COIN1, 5 COIN2 and 1 other coin');
    expect(says(40)).toBe('At the end there were also 5 COIN0, 5 COIN1, 5 COIN2 and 37 other coins');
  });
  it('the page in it is the right one, wherever the tables come to stand, and it stands on the page of the dollars', async () => {
    const r = await right(plain('6d07').trade(at(6, 5), 'ETH', 'B', '3000', '1'));
    const seen = new Set<string>();
    // Sentences above push the tables down over more than a page, in steps smaller than a line: a sentence of two lines takes 29 points, one
    // of one line 17.
    const long = 'a sentence that goes on '.repeat(8).trim();
    for (const n of [0, 1, 2, 3, 5, 9, 14, 40])
      for (let more = 0; more < 32; more++)
        for (let two = 0; two < (n < 3 ? 6 : 1); two++) {
          const above = [...Array<string>(two).fill(long), ...Array.from({ length: more }, (_, i) => `Line ${i}.`)];
          const changed = { ...withCoins(r, n), statement: [...r.result.statement, ...above] };
          const file = printed(r, changed);
          expect(checkPrinted(file, { ...r.result, ...changed }), `${n} coins, ${more} lines, ${two} of two`).toEqual([]);
          seen.add(
            /See (below|above and below|above|pages? [^.]*)\./
              .exec(file.pages!.map((page) => page.join(' ')).join(' '))![1]!
              .replaceAll(/\d+/g, 'N'),
          );
        }
    expect([...seen].sort()).toEqual(['above', 'above and below', 'page N', 'pages N and N', 'pages N to N']);
  });
  it('a wrong page is noticed', async () => {
    const r = await right(plain('6d08').trade(at(6, 5), 'ETH', 'B', '3000', '1'));
    const file = printed(r, { statement: [...r.result.statement, ...Array.from({ length: 12 }, (_, i) => `Line ${i}.`)] });
    const wrong = file.pages!.map((page) => page.map((text) => text.replace(/See (above|page \d+)\./, 'See page 9.')));
    expect(checkPrinted({ ...file, pages: wrong }, r.result)).toHaveLength(1);
  });
  it('in the rows an amount that was cut says so, and none ends in zeros', async () => {
    // Three at different prices, and one of them sold: its cost has no last digit.
    const trader = plain('6d09');
    for (const [i, px] of ['3000.1', '3000.7', '3001.1'].entries()) trader.trade(at(6, 5 + i), 'ETH', 'B', px, '0.01');
    const r = await right(trader.trade(at(5, 5), 'ETH', 'A', '3011.9', '0.01'));
    const rows = pdfText(
      pdfOf('0x', { result: { ...r.result, events: r.rows.length }, rows: r.rows, csvSha256: 'f'.repeat(64), by: key }),
    ).join('\n');
    expect(/\d~ /.test(rows)).toBe(true);
    expect(rows.includes('Where an amount ends in ~ it did not fit. The whole one stands in the line below it.')).toBe(true);
    for (const row of r.rows)
      for (const amount of [row.size, row.price, row.result, row.venueFee, row.funding, row.change, row.balanceAfter])
        if (amount !== null) {
          expect(amount).not.toMatch(/\.\d*0$/);
          expect(rows.includes(amount), amount).toBe(true);
        }
  });
});

describe('5: the page and the files count alike', () => {
  const shown = async (r: Assessed, signed: boolean): Promise<[string, string[][]][]> => {
    const record = finished('0x', r);
    const page = await Page.open(serving([record]), { hash: `#${record.record.id}` });
    // Beside the figures stands who signs and what it is worth, or that nobody does.
    expect(page.$('.file .seal').textContent).toMatch(
      signed ? /^Signed by INTAFACED, but only with a TEST KEY\. That proves nothing yet/ : /^NOT SIGNED/,
    );
    expect(page.all('.not-signed').length > 0).toBe(!signed);
    const out = page.all('.figures section.t').map((t): [string, string[][]] => [
      t.querySelector('h3').textContent,
      [...t.querySelectorAll('.item')].map((row) => {
        const [name, more] = [row.querySelector('.name'), row.querySelector('.name small')?.textContent ?? ''];
        // What the figure is exactly, the page says besides.
        return [name.childNodes[0].textContent, row.querySelector('.n').textContent, more.replace(/^exactly [^ ]+(, |$)/, '')];
      }),
    ]);
    await page.close();
    return out;
  };
  it.each<[string, boolean, () => Trader]>([
    // Results with half cents, where adding first and rounding later gives another figure.
    [
      'dollars and perps',
      true,
      () =>
        plain('6501')
          .trade(at(7, 5), 'ETH', 'B', '3000.1', '0.0105')
          .trade(at(7, 6), 'ETH', 'A', '3001.7', '0.0105')
          .trade(at(6, 5), 'ETH', 'B', '3000.3', '0.0111'),
    ],
    [
      'coins and perps',
      true,
      () => plain('6502').trade(at(7, 5), SPOT, 'B', '20', '10.13').trade(at(6, 5), 'ETH', 'A', '3000.3', '0.0111'),
    ],
    ['coins and nothing else', true, () => new Trader('6503').deposit(at(9, 1), '1000').trade(at(7, 5), SPOT, 'B', '20', '10')],
    ['nothing but a deposit', true, () => new Trader('6504').deposit(at(9, 1), '1000')],
    ['an overview', false, () => plain('6505').trade(at(7, 5), SPOT, 'B', '20', '10').strange(at(3), '1')],
  ])('%s', async (_, signed, make) => {
    const r = await assess(make().account(), null);
    expect(r.verdict.signable).toBe(signed);
    const page = await shown(r, signed);
    const lines = summary('0x', { r: { ...r.result, events: r.rows.length }, by: signed ? BY : null });
    expect(page.map(([title]) => title)).toEqual(r.result.tables.map((t) => t.title));
    const plainly = (text: string): string => text.replaceAll('−', '-').replaceAll(/[,()]/g, '').replace(/\s+/g, ' ').trim();
    for (const [title, rows] of page) {
      const from = lines.findIndex(([label]) => label === title) + 1;
      expect(from).toBeGreaterThan(0);
      // The page puts what it all comes to at the end, as on every bill.
      const inFile = lines.slice(from, from + rows.length).map(([label, value]) => `${label.trim()}: ${plainly(value)}`);
      expect(rows.map(([says, amount, more]) => `${says}: ${plainly(`${amount} ${more}`)}`).sort()).toEqual(inFile.sort());
    }
  });
});

it('rates of a day that is still running are read again when an hour has passed', async () => {
  let asked = 0;
  const day = Math.floor(at(0) / DAY);
  const venue = {
    explorer: async () => null,
    info: async () => {
      asked++;
      return Array.from({ length: asked }, (_, hour) => ({
        coin: 'ETH',
        fundingRate: '0.00001',
        premium: '0',
        time: at(0) + hour * HOUR + 21,
      }));
    },
  };
  const none = Object.assign(async () => [], { json: (value: unknown) => value }) as never;
  const lookups = new Lookups(none, venue, { address: '0x', shared: new DayPrices() });
  const find = async (now: number): Promise<number | undefined> => {
    lookups.until = now;
    while (await lookups.find([{ kind: 'rates', coin: 'ETH', day }]));
    return lookups.ratesOf('ETH', day)?.size;
  };
  expect(await find(at(0, 5))).toBe(1);
  expect(await find(at(0, 55))).toBe(1);
  expect(await find(at(0, 61))).toBe(2);
  expect(asked).toBe(2);
});
