import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import { walked } from '../live/trades-of.ts';
import { closedIn, groupsOf, periodStart, tradeResults } from './trade-results.ts';
import { add } from './dec.ts';

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString();
let id = 0;
const fill = (
  minute: number,
  symbol: string,
  side: 'buy' | 'sell',
  amount: string,
  price: string,
  positionBefore: string,
  realisedPnl: string,
  venueFee: string,
): VenueFill =>
  ({
    fillId: `f${++id}`,
    symbol,
    side,
    amount,
    price,
    positionBefore,
    realisedPnl,
    venueFee,
    builderFee: '0',
    feeAsset: 'USDC',
    filledAt: at(minute),
  }) as VenueFill;

// Catches: costs counted twice or not at all, a partly closed position counted as two trades, a flip as one, or a break-even as a loss. Every
// expected figure below was added up by hand from the fills; types and the tests of single trades don't see the sums.
test('the sums of closed trades equal the exchange’s fills added up by hand', () => {
  const fills = [
    // BTC long closed in two parts: 10 + 20 made, 0.3 in fees, 0.5 funding paid: +29.2
    fill(1, 'BTC-PERP', 'buy', '2', '100', '0', '0', '0.1'),
    fill(30, 'BTC-PERP', 'sell', '1', '110', '2', '10', '0.1'),
    fill(90, 'BTC-PERP', 'sell', '1', '120', '1', '20', '0.1'),
    // ETH short turned long in one order of 3: the first trade loses 5 and pays 0.1 + a third of 0.3: -5.2
    fill(2, 'ETH-PERP', 'sell', '1', '50', '0', '0', '0.1'),
    fill(10, 'ETH-PERP', 'buy', '3', '55', '-1', '-5', '0.3'),
    // the second begins with the other 0.2, loses 4 and pays 0.2 more: -4.4
    fill(20, 'ETH-PERP', 'sell', '2', '53', '2', '-4', '0.2'),
    // SOL makes exactly what it costs: 0
    fill(3, 'SOL-PERP', 'buy', '1', '10', '0', '0', '0.1'),
    fill(5, 'SOL-PERP', 'sell', '1', '10.2', '1', '0.2', '0.1'),
    // still open, with a part closed: in no figure
    fill(4, 'BNB-PERP', 'buy', '2', '10', '0', '0', '0.1'),
    fill(6, 'BNB-PERP', 'sell', '1', '20', '2', '10', '0.1'),
  ];
  const funding = [{ symbol: 'BTC-PERP', amount: '-0.5', periodAt: at(60) } as VenueFundingPayment];
  const trades = walked(fills, funding).ended.map((one) => one.trade),
    r = tradeResults(trades);
  expect([r.count, r.won, r.lost, r.even]).toEqual([4, 1, 2, 1]);
  expect(r.total).toBe('19.6');
  expect(r.winRate).toBe('0.25');
  expect([r.averageWin, r.averageLoss, r.average]).toEqual(['29.2', '-4.8', '4.9']);
  // 29.2 / 9.6
  expect(r.profitFactor).toBe('3.041666666666666667');
  // 29.2 / 4.8
  expect(r.payoff).toBe('6.083333333333333333');
  expect([r.best, r.worst, r.drawdown]).toEqual(['29.2', '-5.2', '-9.6']);
  // Nothing is lost between the groups, and what closed on the border belongs to the time that begins there.
  for (const by of ['Market', 'Side', 'Time held', 'Hour opened'] as const)
    expect(add('0', ...groupsOf(trades, by).map((one) => one.results.total))).toBe('19.6');
  const border = Date.parse(at(20));
  expect(closedIn(trades, { to: border }).length + closedIn(trades, { from: border }).length).toBe(4);
  expect(closedIn(trades, { from: border }).map((one) => one.result)).toEqual(['29.2', '-4.4']);
});

// Catches: a list without a loss shown as a factor of 0 or without end, and an empty one as a win rate of 0 %.
test('what nobody can say has no figure', () => {
  const none = tradeResults([]);
  expect([none.winRate, none.average, none.profitFactor, none.averageWin]).toEqual([null, null, null, null]);
  const one = tradeResults([{ id: 'a', market: 'BTC-PERP', side: 'long', result: '5', closedAt: 1 }]);
  expect([one.winRate, one.profitFactor, one.averageLoss, one.payoff]).toEqual(['1', null, null, null]);
});

// Catches: a trade of today missing from "Today" west of London, where the lent account only says the UTC day it closed on.
test('a period begins on the person’s own clock, or with a UTC day where only that is known', () => {
  const now = Date.UTC(2027, 0, 1, 12);
  // A process of its own: the clock of a running one can't be moved in every test pool.
  const asks = `import { periodStart } from ${JSON.stringify(import.meta.resolve('./trade-results.ts'))};
    const all = (utc) => ['Today', '7d', 'This month', 'This year'].map((one) => new Date(periodStart(one, ${now}, utc)).toISOString());
    console.log(JSON.stringify([all(false), all(true)]));`;
  const said = execFileSync(process.execPath, ['--input-type=module', '-e', asks], {
    env: { ...process.env, TZ: 'America/New_York', NODE_NO_WARNINGS: '1' },
    encoding: 'utf8',
  });
  const [year, week] = ['2027-01-01T05:00:00.000Z', '2026-12-25T12:00:00.000Z'];
  const utc = '2027-01-01T00:00:00.000Z';
  expect(JSON.parse(said)).toEqual([
    [year, week, year, year],
    [utc, '2026-12-25T00:00:00.000Z', utc, utc],
  ]);
});
