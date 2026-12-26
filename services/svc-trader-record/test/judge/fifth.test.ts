import { onDay } from '../../src/domain/evidence.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '../../src/money.js';
import { DayPrices, Lookups } from '../../src/venue/proofs.js';
import { assess, type Assessed } from '../support/assess.js';
import { DAY, FULL_COIN, HOUR, num, SPOT, str, Trader, UNPRICED } from '../support/trader.js';
import { amountOf, compare } from '../support/truth.js';

/** What a later version did wrong, by number. What needs a store or a server is in `test/e2e/gaps.test.ts`. */
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const open = (r: Assessed): string[] => r.verdict.checks.filter((c) => c.outcome !== 'passed').map((c) => c.name);
const plain = (seed: string, now?: number): Trader =>
  new Trader(seed, now).deposit(at(20, 1), '10000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').trade(at(8, 5), 'BTC', 'A', '60100', '0.1');
async function right(trader: Trader): Promise<Assessed> {
  const r = await assess(trader.account(), null);
  expect(open(r)).toEqual([]);
  expect(compare(r, trader)).toEqual({ wrong: [], stated: [] });
  return r;
}

afterEach(() => vi.restoreAllMocks());

describe('1: a way into staking and out again that the list lacks', () => {
  const staker = (): Trader =>
    plain('a101')
      .trade(at(7, 5), SPOT, 'B', '50', '100')
      .stake(at(6, 5), '99')
      .unstake(at(5, 5), '99')
      .trade(at(4, 5), SPOT, 'A', '20', '50');
  it("both ways: the venue's own history of staking has them", async () => {
    await right(staker());
    const account = staker().account();
    account.ledger = account.ledger.filter((l) => l.delta.type !== 'cStakingTransfer');
    const r = await assess(account, null);
    expect(open(r)).toContain('transfers');
    expect(r.result.says).toMatch(
      /By Hyperliquid's history of staking 99 coins went into staking on \d+ \w+ 20\d\d, and its list of entries has no staking from that time\./,
    );
  });
  it('an entry that the history of staking lacks is no evidence either', async () => {
    const account = staker().account();
    account.stakes = account.stakes.filter((s) => s.delta.cDeposit === undefined);
    expect(open(await assess(account, null))).toEqual(['transfers']);
  });
  it('page one always speaks of pairs, and says what would still be right', async () => {
    const { result } = await right(staker());
    const pairs = result.statement.find((s) => s.startsWith('The gap we cannot see'))!;
    expect(pairs).toContain(
      'if money or coins went out and the same amount came back, or the other way round, and Hyperliquid lists neither, we cannot notice it',
    );
    expect(pairs).toContain('What was there at the end and the results of perps would still be right.');
  });
});

it('2: a day is missing in the daily amounts, and a later start makes no record hold', async () => {
  const trader = new Trader('a201')
    .deposit(at(40, 1), '100000')
    .trade(at(39, 5), 'BTC', 'B', '60000', '0.1')
    .trade(at(38, 5), 'BTC', 'A', '60100', '0.1')
    .point(at(20, 5));
  for (const day of [15, 12, 9, 6, 3]) trader.trade(at(day, 5), 'BTC', 'B', '60000', '0.1').trade(at(day, 15), 'BTC', 'A', '60100', '0.1');
  trader.point(at(2, 5));
  const account = trader.account();
  // The oldest trades are gone at the venue, so the record starts later. That much is right.
  account.fills.splice(0, 1);
  expect((await assess(account, null)).result.completeness).toBe('complete_from');
  const date = new Date(at(6)).toISOString().slice(0, 10);
  account.days = account.days.filter((d) => d.date !== date);
  for (const from of [null, at(8), at(4), at(2)]) {
    const r = await assess(account, from);
    expect(r.verdict.signable).toBe(false);
    expect(r.verdict.checks.find((c) => c.name === 'volume')!.says).toBe(
      `Hyperliquid gives no traded amount for ${onDay(Date.parse(date))}.`,
    );
  }
});

describe('3: a day that a list of prices lacks', () => {
  const candle = (n: number, c: string) => ({ t: n * DAY, l: c, h: c, c });
  const [lacks, whole] = [
    [candle(10, '10'), candle(12, '30')],
    [candle(10, '10'), candle(11, '29'), candle(12, '30')],
  ];
  const venueWith = (answers: unknown[]) => {
    const reader = { asked: 0, explorer: async () => null, info: async () => answers[Math.min(reader.asked++, answers.length - 1)] };
    return reader;
  };
  const lookupsAt = (venue: ReturnType<typeof venueWith>, shared: DayPrices, apartMs: number) =>
    new Lookups((async () => []) as never, venue, { address: '0x', shared, apartMs });
  const wants = [
    { kind: 'close', coin: 'ETH', day: 11 },
    { kind: 'close', coin: 'ETH', day: 11 },
  ] as const;
  it('one round asks once for one thing, and two answers of one moment are one answer', async () => {
    const venue = venueWith([lacks, lacks, whole]);
    const lookups = lookupsAt(venue, new DayPrices(), 60_000);
    while (await lookups.find(wants));
    expect(venue.asked).toBe(1);
    // Not known yet, and least of all the price of the day before.
    expect(lookups.close('ETH', 11)).toBeUndefined();
  });
  it.each([
    ['lacks it as well: nobody traded that day', lacks, '10'],
    ['has it', whole, '29'],
  ])('a second answer that comes later and %s', async (_, second, close) => {
    const lookups = lookupsAt(venueWith([lacks, second]), new DayPrices(), 20);
    // `ticks` of src/clock.ts stands still here until it is moved on.
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    while (await lookups.find(wants));
    now += 40;
    while (await lookups.find(wants));
    expect(formatAmount(lookups.close('ETH', 11)!)).toBe(close);
  });
  it('what one record has read, the next one does not ask for again', async () => {
    const venue = venueWith([whole]);
    const shared = new DayPrices();
    for (let n = 0; n < 3; n++) {
      const lookups = lookupsAt(venue, shared, 60_000);
      while (await lookups.find(wants));
      expect(formatAmount(lookups.close('ETH', 11)!)).toBe('29');
    }
    expect(venue.asked).toBe(1);
  });
});

it('4: all of a coin is sent, and a fee in the same coin takes the rest', async () => {
  const trader = plain('a401').trade(at(7, 5), SPOT, 'B', '10', '100');
  trader
    .send(at(6, 5), 'HYPE', str(trader.hype() - num('1')), '900.00', 1, '1')
    .receive(at(5, 5), 'HYPE', '10', '500.00')
    .send(at(4, 5), 'HYPE', '10', '500.00');
  const { result } = await right(trader);
  const lines = ['bought', 'coin_venue_fees', 'paid_in', 'paid_out', 'transfer_fees', 'end'].map((line) => amountOf(result, 'HYPE', line));
  expect(lines).toEqual(['100', '-0.07', '10', '-108.93', '-1', '0']);
});

describe('5: a perp of another deployer on the day that is still running', () => {
  const now = at(0) + 6 * HOUR;
  const trader = (): Trader =>
    plain('a501', now)
      .trade(at(0) + 2 * HOUR, FULL_COIN, 'B', '4000', '1')
      .trade(at(0) + 3 * HOUR, FULL_COIN, 'A', '4001', '1');
  it('counts in full, so the running day still has to have the same trades', async () => {
    await right(trader());
    const account = trader().account();
    account.days.at(-1).userCross = '0';
    expect(open(await assess(account, null))).toEqual(['volume']);
  });
  it('whose deployer takes another share: how it counts is not known, so the check is open', async () => {
    const account = trader().account();
    const r = await assess(account, null, [account], (request, answer) =>
      request.type === 'allPerpMetas'
        ? JSON.parse(JSON.stringify(answer).replaceAll('"deployerFeeScale":"1.0"', '"deployerFeeScale":"0.5"'))
        : answer,
    );
    expect(r.verdict.checks.find((c) => c.name === 'volume')).toMatchObject({
      outcome: 'no_evidence',
      says: expect.stringContaining('Ask again when that day is over'),
    });
  });
});

it('6: a perp that is paid in another coin than USDC: refused, with a clear sentence', async () => {
  const trader = plain('a601').trade(at(6, 5), UNPRICED, 'B', '100', '1').trade(at(5, 5), UNPRICED, 'A', '101', '1');
  const r = await assess(trader.account(), null);
  expect(r.verdict.signable).toBe(false);
  expect(r.verdict.checks.find((c) => c.name === 'entries')).toEqual({
    name: 'entries',
    outcome: 'no_evidence',
    says: 'unp:GOLD is a market whose results are paid in NOPRICE and not in USDC. We do not sign records with such markets yet.',
  });
  // Nothing of it is counted as dollars, also not in the overview.
  expect(r.result.totals.accounts.map((a) => a.coin)).toEqual(['USDC', 'NOPRICE']);
});

it('7: what the venue rounds when it sells crumbs is in the margin of funding, and has a sentence of its own', async () => {
  const trader = plain('a701')
    .trade(at(7, 5), SPOT, 'B', '20', '0.04')
    .dust(at(6))
    .trade(at(5, 5), 'BTC', 'B', '60000', '0.1')
    .trade(at(4, 5), 'BTC', 'A', '60000', '0.1');
  const r = await assess(trader.account(), null);
  expect(open(r)).toEqual([]);
  expect(compare(r, trader).wrong).toEqual([]);
  expect([r.result.dollarsOffBy, r.result.fundingOffBy]).toEqual(['0.01', '0.01']);
  expect(r.result.statement.join(' ')).toContain('The dollars at the end could be off by up to $0.01');
  expect(r.result.notes.join(' ')).not.toContain('All funding together adds up exactly');
});

describe('coins that nobody has a price for', () => {
  const holder = (coin: string): Trader => plain('ac01').receive(at(6, 5), coin, '90000', '0.0', 'spotTransfer');
  it.each(['JUNK', 'WHAT'])('%s: its number and the name the exchange gives it, and the dollars stay as they are', async (coin) => {
    const without = await right(plain('ac01'));
    const { result } = await right(holder(coin));
    expect(result.totals.accounts[0]).toEqual(without.result.totals.accounts[0]);
    expect(result.totals.perps).toEqual(without.result.totals.perps);
    expect(result.totals.accounts[1]).toMatchObject({ coin, start: '0', end: '90000' });
  });
  it('an overview that is not signed says about what coins were worth, and that nobody checked it', async () => {
    const trader = plain('ac04')
      .trade(at(6, 5), SPOT, 'B', '20', '10')
      .receive(at(6, 6), 'JUNK', '7', '0.0', 'spotTransfer')
      .strange(at(3), '1');
    const { result } = await assess(trader.account(), null);
    expect(result.signable).toBe(false);
    expect(result.totals.estimate!.coins).toEqual([
      { coin: 'HYPE', amount: '9.993', worth: '199.86' },
      { coin: 'JUNK', amount: '7', worth: null },
    ]);
    expect(result.notes.join(' ')).toContain('What coins were worth is an estimate');
  });
});

it('a row that only our store still has is counted on page one', async () => {
  const account = plain('ad01').account();
  const r = await assess(account, null, [account], undefined, [at(9, 5)]);
  expect(r.result.savedRows).toBe(1);
  expect(r.result.statement).toContain('Hyperliquid no longer lists 1 of these entries. We saved it when it did.');
});
