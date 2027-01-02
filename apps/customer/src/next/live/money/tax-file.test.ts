import type { DayRates } from '@intafaced/contracts/trade-day-rates-procedures';
import { describe, expect, it } from 'vitest';
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import type { Trade } from '../../plug';
import { walked } from '../trades-of';
import { rowsOf, yearsOf } from './activity';
import { soldOf } from './coins';
import { salesOf, type Method } from './lots';
import { none } from './month.testkit';
import { movedOf, type Moved } from './moved';
import { ratesOf, ratesSince, yearFile, type TaxReport } from './tax-file';

const on = (day: string, time = '12:00:00') => new Date(`${day}T${time}`).getTime();
const fill = (
  symbol: string,
  side: 'buy' | 'sell',
  amount: string,
  price: string,
  at: number,
  fee: string,
  more: Partial<VenueFill> = {},
): VenueFill => ({
  fillId: `${symbol}-${side}-${at}`,
  venueClientOrderId: null,
  symbol,
  side,
  price,
  amount,
  role: 'taker',
  venueFee: fee,
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: new Date(at).toISOString(),
  ...more,
});
/** What came into trading from elsewhere. Nobody here knows what it cost. */
const cameIn = (asset: string, amount: string, at: number): Moved => ({
  ...movedOf({ ...none, fills: [fill(`${asset}-USDC`, 'buy', amount, '1', at, '0')] })[0]!,
  id: `in-${at}`,
  kind: 'in',
  what: 'deposit',
  market: null,
  legs: [{ where: 'trading', asset, amount: dec(amount)! }],
  fee: null,
});
const YEAR_END = new Date(2027, 0, 1).getTime();
/** TEST rates: a dollar was 0.8 euros in November 2025, 0.9 in February and 0.85 on the last Friday before the sale of a Sunday. */
const RATES: DayRates[] = [
  {
    year: 2025,
    days: [
      ['2025-11-10', '1.25'],
      ['2025-12-31', '1.25'],
    ],
  },
  {
    year: 2026,
    days: [
      ['2025-12-31', '1.25'],
      ['2026-02-02', '1.1111'],
      ['2026-03-06', '1.1765'],
      ['2026-04-02', '1.15'],
      ['2026-06-10', '1.2'],
      ['2026-12-31', '1.25'],
    ],
  },
].map(({ year, days }) => ({
  currency: 'EUR',
  year,
  source: { name: 'TEST bank', url: 'https://bank.example/' },
  days: days.map(([day, usd]) => ({ day: day!, usd: usd!, own: '1' })),
}));

/** HYPE bought twice and sold in three parts, the last one half an hour into the next year. Some SOL came from elsewhere and was sold with some bought here. */
const FILLS = [
  fill('HYPE-USDC', 'buy', '10', '20', on('2025-11-10'), '0.2'),
  fill('HYPE-USDC', 'buy', '10', '30', on('2026-02-02'), '0.3'),
  // A Sunday.
  fill('HYPE-USDC', 'sell', '15', '40', on('2026-03-08'), '0.6'),
  fill('HYPE-USDC', 'sell', '1', '10', YEAR_END - 1, '0.01'),
  fill('HYPE-USDC', 'sell', '4', '10', YEAR_END, '0.04'),
  fill('SOL-USDC', 'buy', '1', '100', on('2026-04-02'), '0.1'),
  fill('SOL-USDC', 'sell', '2.5', '120', on('2026-06-10'), '0.3'),
  fill('BTC-PERP', 'buy', '0.01', '90000', on('2026-05-01'), '0.4', { realisedPnl: '0', positionBefore: '0' }),
  fill('BTC-PERP', 'sell', '0.01', '92000', on('2026-06-10', '12:30:00'), '0.41', { realisedPnl: '20', positionBefore: '0.01' }),
  // Half of this one is closed before the year ends, and the rest after it.
  fill('ETH-PERP', 'sell', '1', '3000', on('2026-12-30'), '1', { realisedPnl: '0', positionBefore: '0' }),
  fill('ETH-PERP', 'buy', '0.5', '2900', on('2026-12-31'), '0.5', { realisedPnl: '50', positionBefore: '-1' }),
  fill('ETH-PERP', 'buy', '0.5', '2800', YEAR_END + 1, '0.5', { realisedPnl: '100', positionBefore: '-0.5' }),
] as VenueFill[];
const paid = (symbol: string, amount: string, at: number): VenueFundingPayment => ({
  paymentId: `f${at}`,
  symbol,
  side: 'long',
  size: '0.01',
  markPrice: null,
  rate: '0.0001',
  amount,
  asset: 'USDC',
  periodAt: new Date(at).toISOString(),
});
const FUNDING = [paid('BTC-PERP', '-0.37', on('2026-05-02'))];
const MOVED = [...movedOf({ ...none, fills: FILLS, funding: FUNDING }), cameIn('SOL', '2', on('2026-03-20'))];
const { ended, unshared } = walked(FILLS, FUNDING);
const ROWS = rowsOf(MOVED, () => null);
const YEARS = yearsOf(
  ROWS,
  ended.map((one) => one.trade),
  YEAR_END + 86_400_000,
);
const report = (method: Method, rates: TaxReport['rates'] = null, year = '2026') =>
  yearFile({ year: YEARS.find((one) => one.id === year)!, method, rates, moved: MOVED, ended, unshared });

const cells = (line: string): string[] =>
  [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain ?? '');
/** The lines under a heading, each cell by its column. A second column of the same name has a 2 behind it. */
function under(text: string, heading: string): Record<string, string>[] {
  const lines = text.split('\r\n').map(cells);
  const at = lines.findIndex(([first]) => first === heading);
  const names = lines[at + 1]!.map((name, i, all) => (all.indexOf(name) < i ? `${name} 2` : name));
  const end = lines.findIndex((line, i) => i > at && line.join('') === '');
  return lines.slice(at + 2, end).map((line) => Object.fromEntries(names.map((name, i) => [name, line[i] ?? ''])));
}
const sales = (text: string) => under(text, 'Coins you sold');
const added = (rows: readonly Record<string, string>[], column: string) => str(sumOf(rows.flatMap((row) => dec(row[column]) ?? [])));
/** Name, in the lists, not in them, in the app. */
const together = (text: string) =>
  text
    .split('\r\n')
    .map(cells)
    .filter((line) => /^(Coins you sold, before fees|Futures, before|Funding$|Fees$|Net result$)/.test(line[0]!) && line.length >= 4)
    .map((line) => line.slice(0, 4));

describe('the tax report', () => {
  // Catches: a sale of coins from two purchases with one date for both, or with a cost that isn't theirs.
  it('matches a part sale with the first purchases, each with its date, cost and fees', () => {
    const rows = sales(report('fifo')).filter((row) => row['Coin'] === 'HYPE');
    expect(
      rows.map((row) => [row['Sold'], row['Amount'], row['Bought'], row['Days held'], row['Proceeds, USD'], row['Cost, USD']]),
    ).toEqual([
      ['2026-03-08 12:00:00', '10', '2025-11-10 12:00:00', '118', '400', '200'],
      ['2026-03-08 12:00:00', '5', '2026-02-02 12:00:00', '34', '200', '150'],
      ['2026-12-31 23:59:59', '1', '2026-02-02 12:00:00', '332', '10', '30'],
    ]);
    expect(rows.map((row) => [row['Fees paid when bought, USD'], row['Fees paid when sold, USD'], row['Gain after fees, USD']])).toEqual([
      ['0.2', '0.4', '199.4'],
      ['0.15', '0.2', '49.65'],
      ['0.03', '0.01', '-20.04'],
    ]);
  });

  // Catches: a coin that came from elsewhere with a cost of zero, so that all it brought reads as gain; or with the day it came in as its purchase.
  it('says what it doesn’t know of a coin that came from elsewhere, and still knows the one bought after it', () => {
    const rows = sales(report('fifo', RATES)).filter((row) => row['Coin'] === 'SOL');
    expect(
      rows.map((row) => [
        row['Amount'],
        row['Bought'],
        row['Days held'],
        row['Proceeds, USD'],
        row['Cost, USD'],
        row['Gain after fees, EUR'],
      ]),
    ).toEqual([
      ['2', 'not known', 'not known', '240', 'not known', 'not known'],
      ['0.5', '2026-04-02 12:00:00', '69', '60', '50', expect.stringMatching(/^-?\d+\.\d\d$/)],
    ]);
    expect(rows[0]!['Note']).toBe('Moved in on 2026-03-20. When it was bought and for how much isn’t known here.');
    expect(sales(report('fifo')).at(-1)!['Sold']).toBe('Total of the known amounts');
    // The app counts the average of both, and that nobody knows.
    expect(sales(report('average')).find((row) => row['Coin'] === 'SOL')).toMatchObject({
      'Cost, USD': 'not known',
      'First bought': 'not known',
    });
    expect(report('average')).toContain('In the app: Gains and losses on SOL sales are excluded.');
  });

  // Catches: a sale of the last second of the year in the next one, or the same sale in both.
  it('ends with the year on the person’s own clock, and goes on with what was left of a purchase', () => {
    const next = sales(report('fifo', null, '2027'));
    expect(next.map((row) => [row['Sold'], row['Amount'], row['Cost, USD']])).toEqual([
      ['2027-01-01 00:00:00', '4', '120'],
      ['Total', '', '120'],
    ]);
  });

  // Catches: totals that differ from what the app shows for the year, without a word or with the wrong part of it.
  it.each(['fifo', 'average'] as const)('comes to the app’s own results, and says what isn’t in the lists (%s)', (method) => {
    const text = report(method);
    const year = YEARS.find((one) => one.id === '2026')!;
    const lines = together(text);
    expect(lines.map((line) => line[3])).toEqual([
      year.sold,
      str(sub(dec(year.closed)!, dec(year.sold)!)),
      year.funding,
      year.fees,
      year.booked,
    ]);
    for (const [, listed, rest, app] of lines) expect(add(dec(listed)!, dec(rest)!)).toBe(dec(app)!);
    // The half of the trade that is still open at the year's end.
    expect(lines[1]!.slice(1)).toEqual(['20', '50', '70']);
    // Paid this year: 0.3 + 0.1 for buying, 0.6 + 0.01 + 0.3 for selling, 0.4 + 0.41 for BTC, 1 + 0.5 for ETH = 3.62.
    // In the lists, for selling and BTC: 0.91 + 0.81 = 1.72. For buying what was sold, each in "Fees paid when bought":
    // first in, first out: HYPE 0.2 (of 2025) + 0.15 + 0.03, and half of the SOL bought here 0.05 = 0.43. Together 2.15.
    // average: HYPE 15 of 20 and 1 of 20 of 0.5 = 0.375 + 0.025 = 0.4, and of SOL nobody knows. Together 2.12.
    expect(lines[3]!.slice(1)).toEqual(method === 'fifo' ? ['-2.15', '-1.47', '-3.62'] : ['-2.12', '-1.5', '-3.62']);
    expect(text).toContain('The lists also hold fees of earlier years');
    if (method === 'average') expect(lines[0]![2]).toBe('0');
    expect(added(sales(text).slice(0, -1), 'Gain before fees, USD')).toBe(lines[0]![1]);
  });

  // Catches: a fee that a list takes off and the closing table calls "Not in them", so that the table and the lists end with two net results.
  it.each([
    // 199.4 + 49.65 − 20.04 for the coins and 18.82 for the trade. Fees: 0.38 for buying, 0.61 for selling, 0.81 for the trade.
    ['fifo', null, '-1.8', '247.83'],
    ['fifo', RATES, '-1.8', '247.83'],
    // At 25 each: 600 − 375 − 0.375 − 0.6 and 10 − 25 − 0.025 − 0.01 for the coins. Fees: 0.4, 0.61 and 0.81.
    ['average', null, '-1.82', '227.81'],
    ['average', RATES, '-1.82', '227.81'],
  ] as const)('closes with the fees and the net result of its own lists (%s)', (method, rates, fees, net) => {
    const moved = movedOf({ ...none, fills: FILLS.filter((one) => one.symbol !== 'SOL-USDC'), funding: FUNDING });
    const year = yearsOf(
      rowsOf(moved, () => null),
      ended.map((one) => one.trade),
      YEAR_END + 86_400_000,
    ).find((one) => one.id === '2026')!;
    const text = yearFile({ year, method, rates, moved, ended, unshared });
    const coins = sales(text).slice(0, -1);
    const futures = under(text, 'Futures trades that closed').slice(0, -1);
    const sum = (...of: readonly string[]) => sumOf(of.map((one) => dec(one)!));
    const [, , , charged, result] = together(text);
    expect(charged![1]).toBe(
      str(-sum(added(coins, 'Fees paid when bought, USD'), added(coins, 'Fees paid when sold, USD'), added(futures, 'Fees paid, USD'))),
    );
    expect(result![1]).toBe(str(sum(added(coins, 'Gain after fees, USD'), added(futures, 'Net result, USD'))));
    expect([charged![1], result![1]]).toEqual([fees, net]);
    expect(text).not.toContain('“not known”');
  });

  // Catches: the unknown fee of a coin that came from elsewhere left out of the sum as if it were zero, without a word.
  it('says that a fee nobody knows isn’t in the sum', () => {
    const text = report('fifo');
    const coins = sales(text).slice(0, -1);
    expect(coins.filter((row) => row['Fees paid when bought, USD'] === 'not known').map((row) => [row['Coin'], row['Amount']])).toEqual([
      ['SOL', '2'],
    ]);
    expect(text).toContain('A fee that is “not known” in the lists isn’t counted');
    // That sale's own fee, 0.24 of 0.3, is known and counts, though its gain isn't.
    expect(text).toContain('the known gain, funding and fees of that line still count');
  });

  // Catches: funding inside a result without its own column, and a futures trade among the coins that were sold.
  it('keeps futures apart, with their funding', () => {
    const text = report('fifo', RATES);
    expect(sales(text).some((row) => /PERP|BTC/.test(Object.values(row).join()))).toBe(false);
    expect(under(text, 'Futures trades that closed')[0]).toMatchObject({
      Market: 'BTC-PERP',
      'Result before funding and fees, USD': '20',
      'Funding, USD': '-0.37',
      'Fees paid, USD': '0.81',
      'Net result, USD': '18.82',
      'When closed: EUR for 1 USD': '0.83333333',
      'Rate of': '2026-06-10',
      // 16.6666…, −0.3083… and 0.675 (half up), and what these come to.
      'Result before funding and fees, EUR': '16.67',
      'Funding, EUR': '-0.31',
      'Fees paid, EUR': '0.67',
      'Net result, EUR': '15.69',
    });
  });

  // Catches: a weekend without a rate, the purchase at the rate of the sale, or a rate without the day it is of.
  it('turns each amount into the other currency at the rate of its own day', () => {
    const [first] = sales(report('fifo', RATES));
    expect(first).toMatchObject({
      'When bought: EUR for 1 USD': '0.8',
      'Rate of': '2025-11-10',
      // On the Sunday the bank published none: that of the Friday before.
      'When sold: EUR for 1 USD': '0.84997875',
      'Rate of 2': '2026-03-06',
      'Proceeds, EUR': '339.99',
      'Cost, EUR': '160',
      // 0.2 at 0.8 and 0.4 at 0.84997875
      'Fees paid, EUR': '0.5',
      'Gain after fees, EUR': '179.49',
    });
    expect(report('fifo', RATES)).toContain('https://bank.example/');
    const year = YEARS.find((one) => one.id === '2026')!;
    expect(ratesSince({ year, method: 'fifo', moved: MOVED })).toBe(2025);
    // Eleven days after the last one it is no rate of that day any more.
    expect([on('2027-01-10'), on('2027-01-11')].map((at) => ratesOf(RATES)(at)?.day)).toEqual(['2026-12-31', undefined]);
  });

  // Catches: a trade left out without a word, because the exchange lists its funding only as a daily total.
  it('lists a trade also when its funding isn’t known', () => {
    const one = ended.find(({ trade }) => trade.market === 'BTC-PERP')!;
    const { result: _, ...rest } = one.trade as Trade;
    const year = YEARS.find((each) => each.id === '2026')!;
    const text = yearFile({
      year,
      method: 'fifo',
      rates: null,
      moved: MOVED,
      ended: [],
      unshared: [{ ...one, trade: rest, funding: null }],
    });
    expect(under(text, 'Futures trades that closed')[0]).toMatchObject({
      'Funding, USD': 'not known',
      'Net result, USD': 'not known',
      'Fees paid, USD': '0.81',
    });
    expect(text).toContain('only as a daily total');
    expect(report('fifo')).not.toContain('only as a daily total');
  });

  // Catches: a cent made or lost by the way a sale is split, and an average that isn't the app's own.
  it('loses nothing between the purchases and the sales, whatever was bought and sold', () => {
    let seed = 7;
    const random = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let run = 0; run < 150; run++) {
      const fills: VenueFill[] = [];
      let held = 0;
      let at = on('2026-01-05');
      const trade = (side: 'buy' | 'sell', many: number) => {
        held += side === 'buy' ? many : -many;
        at += 3_600_000;
        const inCoin = side === 'buy' && random(3) === 0;
        // With a fee in the coin itself less of it comes in than was bought.
        const fee = inCoin ? random(Math.min(many, 50)) : 0;
        held -= fee;
        const units = (value: number) => str(BigInt(value) * 10n ** 13n);
        fills.push(
          fill(
            'X-USDC',
            side,
            units(many),
            `${1 + random(900)}.${random(99)}`,
            at,
            inCoin ? units(fee) : `0.0${1 + random(98)}`,
            inCoin ? { feeAsset: 'X' } : {},
          ),
        );
      };
      for (let i = 0; i < 12; i++) {
        if (held > 1 && random(2)) trade('sell', 1 + random(held - 1));
        else trade('buy', 2 + random(99_999));
      }
      if (held) trade('sell', held);
      const moved = movedOf({ ...none, fills });
      const made = soldOf(moved);
      const gain = (method: Method) => {
        let sum: Scaled = ZERO;
        for (const sale of salesOf(moved, method)) {
          expect(sumOf(sale.took.map((one) => one.many))).toBe(sale.many);
          const own = sub(sale.proceeds!, sumOf(sale.took.map((one) => one.cost!)));
          if (method === 'average') expect(own).toBe(made.get(sale.id)?.made);
          sum = add(sum, own);
        }
        return sum;
      };
      expect(gain('fifo')).toBe(gain('average'));
      const fees = (method: Method) => sumOf(salesOf(moved, method).flatMap((sale) => sale.took.map((one) => one.fee!)));
      expect(fees('fifo')).toBe(fees('average'));
    }
  });
});
