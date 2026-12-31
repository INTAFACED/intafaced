/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { compareFees, withSignedApps } from '../../src/domain/fees.js';
import { csvOf } from '../../src/files/csv.js';
import { pdfOf } from '../../src/files/pdf.js';
import { signedBy } from '../../src/files/signed-by.js';
import { inAppFile } from '../../src/venue/apps.js';
import { parseAmount } from '../../src/money.js';
import { assess, type Assessed } from '../support/assess.js';
import { DAY, endOf, HOUR, num, SPOT, str, Trader, type Account } from '../support/trader.js';
import { amountOf, compare } from '../support/truth.js';

/** What an early version did wrong, by number. The third has a file of its own: `end.test.ts`. */

// One fixed moment, far from a full hour. In the first moments of an hour its funding is due and not yet listed, and then no record fits.
vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T12:30:00Z') });
const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const open = (r: Assessed): string[] => r.verdict.checks.filter((c) => c.outcome !== 'passed').map((c) => c.name);
const plain = (seed: string): Trader =>
  new Trader(seed).deposit(at(20, 1), '10000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1').trade(at(8, 5), 'BTC', 'A', '60100', '0.1');
async function right(trader: Trader): Promise<Assessed> {
  const r = await assess(trader.account(), null);
  expect(open(r)).toEqual([]);
  expect(compare(r, trader)).toEqual({ wrong: [], stated: [] });
  return r;
}
const cash = (a: Account, change: string): void => {
  const usdc = a.state.spotState.balances[0];
  usdc.total = str(num(usdc.total) + num(change));
};

describe('1: an entry between other people', () => {
  const [one, two] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`];
  it.each([
    ['a transfer', { type: 'internalTransfer', usdc: '300.0', user: one, destination: two, fee: '0.0' }],
    ['a withdrawal from a vault', { type: 'vaultWithdraw', vault: two, user: one, requestedUsd: '300.0', netWithdrawnUsd: '300.0' }],
  ])('%s', async (_, delta) => {
    const account = plain('f101').account();
    account.ledger.push({ time: at(5), hash: `0x${'7'.repeat(64)}`, delta });
    const r = await assess(account, null);
    expect(open(r)).toContain('entries');
    expect(r.verdict.signable).toBe(false);
  });
});

describe('2: what is left of a coin, sold by the venue', () => {
  const small = (seed: string): Trader => plain(seed).trade(at(7, 5), SPOT, 'B', '20', '0.04').dust(at(6)).point(at(5, 3));
  it('once a day is as it should be', async () => {
    await right(small('f201'));
  });
  it.each<[string, (row: any, account: Account) => void]>([
    ['a purchase', (row) => (row.side = 'B')],
    ['a perp', (row) => (row.coin = 'BTC')],
    ['at noon', (row) => (row.time += 12 * HOUR)],
    ['with a fee', (row) => (row.fee = '0.01')],
    ['twice on one day', (row, account) => account.fills.push({ ...row, time: row.time + 1, startPosition: '0.01', sz: '0.01' })],
  ])('not when it is %s', async (_, change) => {
    const account = small('f202').account();
    change(
      account.fills.find((f) => f.tid === 0),
      account,
    );
    expect((await assess(account, null)).verdict.signable).toBe(false);
  });
  it('and it hides no more than it brought', async () => {
    const account = small('f203').account();
    cash(account, '0.012');
    expect((await assess(account, null)).verdict.signable).toBe(false);
  });
});

describe('4: a fee that can be read two ways', () => {
  /** Half a basis point below the published rate, by a discount of the venue or because an app is in it. */
  const fees = (venueFee: string, appFee: string, app: string | null) => {
    const fill: any = {
      kind: 'fill',
      t: at(3),
      coin: 'BTC',
      market: { kind: 'perp', dex: '', token: 'USDC', base: 'BTC' },
      dir: 'Open Long',
      buy: true,
      px: parseAmount('50000'),
      sz: parseAmount('1'),
      venueFee: parseAmount(venueFee),
      appFee: parseAmount(appFee),
      app,
      feeToken: 'USDC',
      crossed: true,
      liquidated: false,
    };
    const rate = { from: 0n, cross: parseAmount('0.00045'), add: parseAmount('0.00015'), spotCross: 1n, spotAdd: 1n };
    const schedule = { tiers: [rate], referral: parseAmount('0.04'), staking: parseAmount('0.2') };
    return compareFees({
      fills: [fill],
      all: [fill],
      whole: true,
      now: { days: [], schedule } as any,
      label: (coin) => coin,
      volumeRule: () => ({ part: 'full', since: 0 }),
      coinUnit: () => null,
    });
  };
  it('the whole fee of the venue is also its fee for a staker and 0.9 basis points of an app: it says so', () => {
    const { finding, split } = fees('22.5', '0', null);
    expect(finding.outcome).toBe('passed');
    expect([...split.unclear.values()]).toEqual([parseAmount('4.5')]);
  });
  it('with the app named by a signed order there is nothing to ask', () => {
    const { finding, split } = fees('18', '4.5', `0x${'a'.repeat(40)}`);
    expect([finding.outcome, split.unclear.size, split.unconfirmed.size]).toEqual(['passed', 0, 0]);
  });
  it.each([
    ['60000', '3'],
    // Rounded it would be $3.01, and the sum beside it says 3.00.
    ['60111', '3.00555'],
  ])('without one, page one says how much nobody confirms, the same as the sum, and it is signed: at %s', async (price, fee) => {
    const trader = plain('f401').trade(at(4, 5), 'BTC', 'B', price, '0.1', { appBps: '5' });
    const account = trader.account();
    Object.assign(account, { signed: account.signed.filter((s) => s.action.type !== 'order'), appFiles: {} });
    const r = await assess(account, null);
    expect(r.verdict.signable).toBe(true);
    expect(r.result.split.notConfirmed).toEqual({ trades: 1, fees: fee });
    expect(r.result.statement).toContain(
      'Hyperliquid says apps took $3.00. For $3.00 of that, in 1 trade marked "app not confirmed", neither the app nor a signed order confirms it. The fees in total are not affected.',
    );
    const inTables = r.result.tables.flatMap((table) => table.rows).filter((row) => /app fees/i.test(row.says) && row.amount !== null);
    expect(inTables.map((row) => row.amount!.replace('-', ''))).toContain('3.00');
    expect(r.rows.filter((row) => row.app === 'app not confirmed')).toHaveLength(1);
  });
});

it('5: a later start says by how much its funding could be off, a record from the first deposit does not', async () => {
  const trader = plain('f501').trade(at(6, 5), 'BTC', 'B', '60000', '0.5').trade(at(3, 5), 'BTC', 'A', '60100', '0.5');
  const whole = await right(trader);
  expect(whole.result.fundingOffBy).toBeNull();
  const later = await assess(trader.account(), at(7));
  expect(later.result.completeness).toBe('complete_from');
  expect(Number(later.result.fundingOffBy)).toBeGreaterThan(0);
  expect(later.result.statement.join('\n')).toMatch(/Funding in this period could be off by up to \$\d+\.\d\d, because/);
  expect(later.result.statement[0]).toContain('Earlier and later entries are not in it.');
  expect(compare(later, trader).wrong).toEqual([]);
});

describe('7: the fee for opening an account', () => {
  it('with the first transfer it is as it should be', async () => {
    const trader = new Trader('f701').activation(at(10, 1)).deposit(at(10, 1), '5000').trade(at(9, 5), 'BTC', 'B', '60000', '0.1');
    await right(trader);
  });
  it.each<[string, number]>([
    ['a day later', at(9, 1)],
    ['with another transfer', at(4, 1)],
  ])('not %s', async (_, t) => {
    const trader = new Trader('f702').deposit(at(10, 1), '5000');
    if (t < at(4, 1)) trader.activation(t);
    trader.deposit(at(4, 1), '100');
    if (t === at(4, 1)) trader.activation(t);
    expect((await assess(trader.account(), null)).verdict.signable).toBe(false);
  });
});

describe('10: what a reader sees', () => {
  const text = (pdf: Buffer): string =>
    [...pdf.toString('latin1').matchAll(/\/Length (\d+) [^\n]*\nstream\n/g)]
      .map((m) => inflateSync(pdf.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1'))
      .join('\n')
      .replaceAll(/\\([()\\])/g, '$1');

  it('type, amount and coin of a row are whole, a TEST key is named first, and an overview has the transfer fees', async () => {
    const trader = plain('f111')
      .receive(at(6, 5), 'HYPE', '1234567.12345678', '2.00')
      .send(at(5, 5), 'HYPE', '1000000.12345678', '1.00', 1, '0.0', '1.0');
    const { result, rows } = await assess(trader.account(), null);
    const full = { ...result, events: rows.length };
    const by = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0123456789abcdef' }, 'http://127.0.0.1');
    const csv = csvOf(trader.address, { result: full, rows, by }).toString();
    expect(csv.split('\n')[1]).toContain('TEST KEY. That proves nothing yet: anybody could have made this file.');
    const printed = text(pdfOf(trader.address, { result: full, rows, csvSha256: 'f'.repeat(64), by }));
    for (const words of ['transfer_out', '1234567.12345678 HYPE', '1000000.12345678 HYPE']) expect(printed).toContain(words);
    const overview = csvOf(trader.address, { result: full, rows, by: null }).toString();
    expect(overview).toMatch(/# {3}Transfer fees: -1\.00\n/);
    expect(overview.startsWith('# NOT SIGNED')).toBe(true);
  });

  it('a coin that was held before a later start is counted from there', async () => {
    const trader = plain('f121').trade(at(7, 5), SPOT, 'B', '20', '5').trade(at(2, 5), SPOT, 'A', '21', '4');
    const later = await assess(trader.account(), at(5));
    expect(compare(later, trader)).toEqual({ wrong: [], stated: [] });
    expect(['start', 'sold', 'end'].map((line) => amountOf(later.result, 'HYPE', line))).toEqual(['4.9965', '-4', '0.9965']);
  });
});

describe('11: refused by mistake', () => {
  it('two equal withdrawals that Arbitrum has in one transaction', async () => {
    const trader = plain('f211')
      .withdraw(at(6, 5), '100')
      .withdraw(at(6, 5) + 1, '100');
    const account = trader.account();
    const [first, second] = account.ledger.filter((l) => l.delta.type === 'withdraw');
    // One payout for both, each under a number of its own.
    account.arbitrum[first.hash]!.amounts.push('100');
    delete account.arbitrum[second.hash];
    second.hash = first.hash;
    const r = await assess(account, null);
    expect(open(r)).toEqual([]);
  });
  it('an entry about a liquidation, and a move between own balances', async () => {
    await right(plain('f212').between(at(6, 5), '100').liquidation(at(5, 5)));
  });
  it('two trades with one number: only the one in the file of the app is marked', () => {
    const who = `0x${'4'.repeat(40)}`;
    const head = 'time,user,coin,side,px,sz,crossed,special_trade_type,tif,is_trigger,counterparty,closed_pnl,twap_id,builder_fee';
    const line = `2026-12-10T10:00:00.5Z,${who},BTC,Bid,60000,0.1,true,Na,Gtc,false,0x0,0,0,3`;
    const row = { tid: '7', side: 'B', coin: 'BTC', px: '60000', sz: '0.1', app_fee: '3' };
    const mine = { ...row, time_ms: Date.parse('2026-12-10T10:00:00.5Z') };
    const twin = { ...row, coin: 'ETH', time_ms: mine.time_ms + 5_000 };
    expect(inAppFile(`${head}\n${line}\n`, who, [twin, mine])).toEqual([mine]);
  });
});

/** What a later version did wrong. What a server that is behind did there, `test/sim` finds by itself. */
describe('vaults and staking count as outside', () => {
  const says =
    'Vaults and staking count as outside this account. What was gained or lost there, and what is there now, is not in this file.';
  it.each(['100000', '80000'])('90,000 went into a vault and %s came back: both stand in the dollar account', async (back) => {
    const trader = new Trader(`f40${back.length}`)
      .deposit(at(20, 1), '100000')
      .toVault(at(18, 1), '90000')
      .earn(at(17, 1), String(Number(back) - 90_000))
      .fromVault(at(10, 1), back);
    const { result } = await right(trader);
    const lines = ['paid_in', 'to_vaults', 'from_vaults', 'end'].map((line) => amountOf(result, 'USDC', line));
    expect(lines).toEqual(['100000', '-90000', back, String(10_000 + Number(back))]);
    expect(result.totals.perps.together).toBe('0');
    expect(result.statement).toContain(says);
  });
  it('what a vault pays out, and what its leader earns, came back from there. What came after the end of the record is not in it', async () => {
    const trader = new Trader('f411')
      .deposit(at(20, 1), '50000')
      .toVault(at(18, 1), '5000')
      .reward(at(9, 1), 'vaultLeaderCommission', '40')
      .reward(at(8, 1), 'vaultDistribution', '700')
      .reward(at(0) + 1_000, 'vaultDistribution', '1000');
    const { result, rows } = await right(trader);
    expect(['from_vaults', 'end'].map((line) => amountOf(result, 'USDC', line))).toEqual(['740', '45740']);
    expect(rows.filter((row) => row.type === 'from_vault').map((row) => row.change)).toEqual(['40', '700']);
  });
  it('coins that went into staking and came back are counted, and no dollar is in it, whatever they were worth', async () => {
    const trader = plain('f421')
      .trade(at(7, 5), SPOT, 'B', '10', '100', { venueBps: '7' })
      .stake(at(7, 60), '50')
      .unstake(at(6, 60), '30')
      .trade(at(5, 5), SPOT, 'A', '30', '79');
    const { result } = await right(trader);
    const lines = ['bought', 'to_staking', 'from_staking', 'sold', 'coin_venue_fees', 'end'].map((line) => amountOf(result, 'HYPE', line));
    expect(lines).toEqual(['100', '-50', '30', '-79', '-0.07', '0.93']);
    expect(['paid_for_coins', 'got_for_coins'].map((line) => amountOf(result, 'USDC', line))).toEqual(['-1000', '2370']);
    expect(result.statement).toContain('Coins are listed by number. What they were worth is not in this file.');
    expect(result.statement.join(' ')).toContain('For coins that were received, the row gives the exact time');
  });
  it('money that went there before a later start: the sentence is there as well', async () => {
    const trader = plain('f431').toVault(at(7, 5), '900').trade(at(3, 5), 'BTC', 'B', '60000', '0.01');
    const later = await assess(trader.account(), at(5));
    expect(later.result.completeness).toBe('complete_from');
    expect(later.result.statement).toContain(says);
  });
});

it('12.4: coins sent to a second wallet and back change no dollar, and the sale has only its price in the row', async () => {
  const trader = plain('f441')
    .trade(at(7, 5), SPOT, 'B', '10', '100')
    .send(at(6, 10), 'HYPE', '99', '4950.00')
    .receive(at(6, 20), 'HYPE', '99', '4950.00')
    .trade(at(3, 5), SPOT, 'A', '50', '99');
  const later = await assess(trader.account(), at(7));
  expect(open(later)).toEqual([]);
  expect(compare(later, trader).wrong).toEqual([]);
  expect(['paid_out', 'paid_in', 'sold'].map((line) => amountOf(later.result, 'HYPE', line))).toEqual(['-99', '99', '-99']);
  const sale = later.rows.find((row) => row.type === 'trade' && row.side === 'sell' && row.market === 'HYPE/USDC')!;
  expect(sale).toMatchObject({ result: null, statedResult: expect.any(String) });
});

it('14: a new account that was opened with another coin than USDC', async () => {
  const trader = new Trader('f451');
  trader.receive(at(10, 1), 'HYPE', '10', '200').trade(at(8, 1), SPOT, 'A', '20', '1');
  const account = trader.account();
  account.ledger.unshift({
    time: at(10, 1),
    hash: `0x${'3'.repeat(64)}`,
    delta: { type: 'accountActivationGas', amount: '0.05', token: 'HYPE' },
  });
  account.state.spotState.balances.find((b: any) => b.coin === 'HYPE').total = '8.95';
  const r = await assess(account, null);
  expect(r.verdict.checks.find((c) => c.name === 'transfers')!.says).not.toContain('a fee for opening the account');
});

describe('7: a row that is no trade cannot be read', () => {
  it.each([
    ['of nothing', { sz: '0.0' }],
    ['at no price', { px: '0' }],
    ['at a price below zero', { px: '-99999.1' }],
    ['of less than nothing', { sz: '-0.1' }],
  ])('%s', async (_, change) => {
    const account = plain('f701').account();
    Object.assign(account.fills[0], change);
    await expect(assess(account, null)).rejects.toThrow('not above zero');
  });
});

describe('11: every dollar of a transfer is in its row', () => {
  it('two fees in one coin are added up', async () => {
    const trader = plain('f461').trade(at(7, 5), SPOT, 'B', '20', '10').send(at(6, 5), 'HYPE', '2', '40.00', 1, '0.0004', '0.0');
    const account = trader.account();
    // The same entry, with a fee in the coin besides the network's.
    Object.assign(account.ledger.at(-1).delta, { fee: '0.01', feeToken: 'HYPE' });
    for (const rows of Object.values(account.otherSide))
      for (const row of rows) if (row.delta.token === 'HYPE') Object.assign(row.delta, { fee: '0.01', feeToken: 'HYPE' });
    account.state.spotState.balances.find((b: any) => b.coin === 'HYPE').total = str(trader.hype() - num('0.01'));
    const { rows, result } = await assess(account, null);
    const row = rows.find((r) => r.type === 'transfer_out')!;
    expect(row).toMatchObject({ change: '-2.0104', venueFee: '0.0104', feeToken: 'HYPE' });
    expect(['paid_out', 'transfer_fees'].map((line) => amountOf(result, 'HYPE', line))).toEqual(['-2', '-0.0104']);
  });
});

describe('14: an app that is confirmed counts as confirmed', () => {
  const who = `0x${'aB'.repeat(20)}`;
  it('an address written in capitals in the file of the app', () => {
    const head = 'time,user,coin,side,px,sz,crossed,special_trade_type,tif,is_trigger,counterparty,closed_pnl,twap_id,builder_fee';
    const line = `2026-12-10T10:00:00Z,${who},BTC,Bid,60000,0.1,true,Na,Gtc,false,0x0,0,0,3`;
    const fill = { tid: '7', side: 'B', coin: 'BTC', px: '60000', sz: '0.1', app_fee: '3', time_ms: Date.parse('2026-12-10T10:00:00Z') };
    expect(inAppFile(`${head}\n${line}\n`, who.toLowerCase(), [fill])).toEqual([fill]);
  });
  it('an order that names no app: the whole fee is the venue’s, and nothing is unclear', () => {
    const fill: any = {
      kind: 'fill',
      hash: '0x1',
      coin: 'BTC',
      buy: true,
      sz: parseAmount('1'),
      px: parseAmount('50000'),
      appFee: 0n,
      app: null,
    };
    const [marked] = withSignedApps([fill], [{ hash: '0x1', coin: 'BTC', buy: true, size: parseAmount('1'), app: null, tenths: 0 }]);
    expect(marked).toMatchObject({ isWithoutApp: true, app: null });
  });
});

it('4: two trades are missing, and a new one of the same size makes up for them in a sum that is out of date', async () => {
  const now = at(0) + 14 * HOUR + 600_000;
  const trader = new Trader('f471', now)
    .deposit(at(30, 1), '100000')
    .trade(at(20, 5), 'ETH', 'B', '1999.10', '1')
    .trade(at(20, 6), 'ETH', 'A', '2000.90', '1')
    .trade(at(5, 5), 'BTC', 'B', '60000', '0.1')
    .trade(at(4, 5), 'BTC', 'A', '60100', '0.1')
    .trade(now - 120_000, 'ETH', 'B', '2000', '2');
  await right(trader);
  const less = (text: string): string => str(num(text) - num('4000'));
  const bad = trader.account();
  bad.fills.splice(0, 2);
  const [, life] = bad.portfolio.find(([span]) => span === 'allTime')!;
  life.vlm = less(life.vlm);
  // Both sums are as old, and only the point of time says otherwise. On real accounts that was never so.
  bad.days.at(-1).userCross = less(bad.days.at(-1).userCross);
  expect((await assess(bad, null)).verdict.signable).toBe(false);
});

it('a first position that is opened within a moment after a full hour, and pays for that hour already', async () => {
  const trader = new Trader('f481')
    .deposit(at(20, 1), '10000')
    .trade(at(9, 60) + 10, 'BTC', 'B', '60000', '0.1')
    .trade(at(8, 60) + 10, 'BTC', 'A', '60100', '0.1');
  expect(trader.account().funding.some((f) => f.time < at(9, 61))).toBe(true);
  await right(trader);
});

it('a position nobody has traded since the record ends: it says exactly that, and when to ask again. A coin needs no price', async () => {
  const untraded = (account: Account, market: string) =>
    // The day prices of an account go up to its own moment, and here that is right before the next day begins.
    assess(account, null, [account], (request, whole) =>
      request.type === 'candleSnapshot' && request.req.coin === market ? (whole as any[]).filter((c) => c.t < endOf(account.at)) : whole,
    );
  const holder = plain('f491').trade(at(5, 5), SPOT, 'B', '20', '5');
  expect(open(await untraded(holder.account(), SPOT))).toEqual([]);

  const r = await untraded(plain('f492').trade(at(2, 5), 'ETH', 'B', '3000', '1').account(), 'ETH');
  expect(r.verdict.completeness).toBe('not_confirmed');
  expect(r.result.says).toMatch(
    /^NOT SIGNED\. We found nothing wrong, .*nobody has traded ETH since \d+ \w+ 20\d\d, 00:00 \(UTC\).*Ask again in an hour or two/,
  );
});
