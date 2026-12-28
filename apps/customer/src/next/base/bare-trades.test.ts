/** What the trades without a stop can lose together: never more than the account holds, and what they share counted once. Every sum is worked out by hand. */
import { describe, expect, it } from 'vitest';
import type { Account, Position, Short } from '../plug.ts';
import { behindEach } from './aside.ts';
import { bareTradesLine, bareTradesOf } from './bare-trades.ts';

const worth = (equity: string): Account => ({ equity, free: equity, marginUsed: '0', withdrawable: '0', openProfit: '0' });
/** 200 at $100 is $20,000, so 10% against it is $2,000. */
const cross = (market: string, over: Partial<Position> = {}): Position => ({
  market,
  side: 'long',
  size: '200',
  mark: '100',
  entry: '100',
  value: '20000',
  profit: '0',
  share: '0',
  margin: '2000',
  leverage: '10',
  marginMode: 'cross',
  liquidation: null,
  room: null,
  stop: null,
  target: null,
  guardsRead: 'known',
  paid: null,
  openedAt: null,
  ...over,
});
/** $200 set aside for it and $50 of that lost: $150 can still go. */
const isolated = (market: string, over: Partial<Position> = {}): Position =>
  cross(market, { marginMode: 'isolated', margin: '200', profit: '-50', ...over });
const [btc, eth, tsla] = ['BTC-PERP', 'ETH-PERP', 'xyz:TSLA-PERP'] as const;
const cost = (equity: string, ...open: Position[]) =>
  bareTradesLine(bareTradesOf(open, { backingEquity: behindEach(worth(equity), open) }))?.cost;

describe('trades without a stop, a 10% move against each', () => {
  it('cross alone: 2,000, or all there is', () => {
    expect(cost('5000', cross(btc))).toBe('2000');
    expect(cost('1000', cross(btc))).toBe('1000');
    // 2,000 + 2,000 on one balance
    expect(cost('5000', cross(btc), cross(eth))).toBe('4000');
    expect(cost('1000', cross(btc), cross(eth))).toBe('1000');
  });

  it('isolated alone: 200 − 50 = 150 for each, whatever else there is', () => {
    expect(cost('1000', isolated(btc))).toBe('150');
    // 150 + (400 − 50 = 350)
    expect(cost('1000', isolated(btc), isolated(eth, { margin: '400' }))).toBe('500');
  });

  // Catches: "$1,150 at risk" in an account worth $1,000, because what is set aside for ETH was counted behind BTC once more.
  it('both: 150 of the isolated one, and at most the other 850 of the cross one', () => {
    expect(cost('1000', cross(btc), isolated(eth))).toBe('1000');
    // 2,000 is less than the 4,850 that BTC could take: 2,000 + 150
    expect(cost('5000', cross(btc), isolated(eth))).toBe('2150');
    // 2,000 + 2,000 end at 850, + 150
    expect(cost('1000', cross(btc), cross('SOL-PERP'), isolated(eth))).toBe('1000');
  });

  it('a cross trade beside an isolated one that has its stop: 1,000 − 150 = 850', () => {
    const covered = isolated(eth, { stop: { orderId: 's', trigger: '95', result: null, open: null } });
    expect(cost('1000', cross(btc), covered)).toBe('850');
    expect(cost('1000', cross(btc), cross('SOL-PERP'), covered)).toBe('850');
  });

  // Catches: BTC's 1,000 and TSLA's 2,000 added up to $3,000, because the one balance behind both lists was seen behind the first alone.
  it('crypto and stocks on one balance: it is counted once', () => {
    const short = { side: 'short' } as const;
    const open = [cross(btc), cross(tsla, short)];
    expect(bareTradesLine(bareTradesOf(open, { backingEquity: behindEach(worth('1000'), open) }))).toEqual({
      words: 'BTC and TSLA have no auto-sell or auto-close; a 10% move against each would cost up to $1,000 together.',
      cost: '1000',
    });
    expect(cost('10000', ...open)).toBe('4000');
    expect(cost('1000', cross(tsla, short))).toBe('1000');
    // the isolated one lies in the other list, and its 150 in the same balance: 850 + 150
    expect(cost('1000', cross(btc), isolated(tsla, short))).toBe('1000');
    expect(cost('1000', isolated(btc), cross(tsla, short))).toBe('1000');
  });

  // Catches: 150 of another coin taken off a balance of dollars that they never lay in.
  it('an isolated trade that counts in another coin takes nothing off the one balance', () => {
    const covered = isolated('flx:GOLD-PERP', { dollar: 'USDH', stop: { orderId: 's', trigger: '95', result: null, open: null } });
    expect(cost('1000', cross(btc), covered)).toBe('1000');
    expect(cost('1000', cross(btc), { ...covered, dollar: null })).toBe('1000');
  });

  it('says no sum where the figures don’t fit together: 150 set aside in an account worth 100', () => {
    const open = [cross(btc), isolated(eth)];
    expect(bareTradesLine(bareTradesOf(open, { backingEquity: behindEach(worth('100'), open) }))).toEqual({
      words: 'BTC and ETH have no auto-sell. What a bad day would cost can’t be read right now.',
      cost: null,
    });
  });
});

/** The exchange keeps the money of each list of markets by itself. */
const three = (equity: string | null): Short => ({ equity, marginUsed: '0', free: equity });
const lists = (main: string | null, stocks: string | null, all: string | null): Account => ({
  ...worth(main ?? '0'),
  equity: main,
  together: {
    ...three(all),
    lists: [
      { list: '', rate: '1', ...three(main) },
      { list: 'xyz', rate: '1', ...three(stocks) },
    ],
  },
});
describe('trades without a stop on two lists of markets with money of their own', () => {
  const open = [cross(btc), cross(tsla, { side: 'short' })];
  const said = (a: Account | null, trades = open) =>
    bareTradesLine(bareTradesOf(trades, { backingEquity: behindEach(a, trades), apart: !!a?.together }));

  it('lose each its own money: 1,000 + 500', () => {
    expect(said(lists('1000', '500', '1500'))?.cost).toBe('1500');
  });

  // Catches: what is set aside for a stock taken off the money that crypto has, and a loss that is more than either list holds.
  it('share only what the isolated ones of the same list leave', () => {
    // BTC all of its 1,000, and TSLA its own 150
    expect(said(lists('1000', '500', '1500'), [cross(btc), isolated(tsla)])?.cost).toBe('1150');
    // 1,000 − 150 = 850 for BTC and 150 for ETH; 500 for TSLA
    expect(said(lists('1000', '500', '1500'), [cross(btc), isolated(eth), cross(tsla)])?.cost).toBe('1500');
  });

  it('have no sum while nobody knows what stands behind one of them', () => {
    for (const a of [null, { ...worth('0'), equity: null }, lists('1000', null, null)])
      expect(said(a)).toEqual({
        words: 'BTC and TSLA have no auto-sell or auto-close. What a bad day would cost can’t be read right now.',
        cost: null,
      });
  });
});
