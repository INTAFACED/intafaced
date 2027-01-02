/** What the trades without a stop can lose together: never more than the account holds, and what they share counted once. Every sum is worked out by hand. */
import { describe, expect, it } from 'vitest';
import type { Account, Position, Short } from '../plug.ts';
import { behindEach } from './aside.ts';
import { badNightOf, bareTradesLine, bareTradesOf, type HeldTrade } from './bare-trades.ts';
import { sub } from './dec.ts';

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
      words: 'BTC and TSLA have no stop loss; a 10% move against each would cost up to $1,000 together.',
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
      words: 'BTC and ETH have no stop loss. What a bad day would cost can’t be read right now.',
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
        words: 'BTC and TSLA have no stop loss. What a bad day would cost can’t be read right now.',
        cost: null,
      });
  });
});

/** 200 at $100 with a stop for all of it, and $5,000 that the trades share. Each goes 10% against, which is $2,000 without a stop. */
const heldTrade = (market: string, over: Partial<HeldTrade> = {}): HeldTrade => ({
  market,
  coin: market,
  side: 'long',
  bareSize: '200',
  mark: '100',
  maxLoss: '5000',
  worstDay: null,
  pool: { id: '', money: '5000' },
  stops: [],
  ...over,
});
const stoppedAt = (price: string, size = '200') => ({ bareSize: sub('200', size), stops: [{ price, size }] });

describe('one bad night, all trades together', () => {
  it('a stop limits it only where the price gets that far, and a part without one goes on', () => {
    expect(badNightOf([heldTrade('BTC')], null)).toMatchObject({ cost: '2000', shown: '$2,000', words: 'if BTC falls 10% tonight' });
    // 200 × (100 − 96)
    expect(badNightOf([heldTrade('BTC', stoppedAt('96'))], null)?.cost).toBe('800');
    // the stop is 30 away, the night goes 10
    expect(badNightOf([heldTrade('BTC', stoppedAt('70'))], null)?.cost).toBe('2000');
    // 50 × 4 + 150 × 10
    expect(badNightOf([heldTrade('BTC', stoppedAt('96', '50'))], null)?.cost).toBe('1700');
    // a short: 200 × (103 − 100)
    expect(badNightOf([heldTrade('BTC', { side: 'short', ...stoppedAt('103') })], null)?.cost).toBe('600');
  });

  it('never more than the money there is, and what trades share counts once', () => {
    const [btc, eth, sol] = ['BTC', 'ETH', 'SOL'].map((one) => heldTrade(one)) as [HeldTrade, HeldTrade, HeldTrade];
    // 3 × 2,000 on one balance of 5,000
    expect(badNightOf([btc, eth, sol], null)).toMatchObject({ cost: '5000', shown: 'up to $5,000', each: { BTC: '2000', SOL: '2000' } });
    // 2,000 + 150 set aside for the other
    expect(badNightOf([btc, { ...eth, pool: null, maxLoss: '150' }], null)).toMatchObject({ cost: '2150', each: { ETH: '150' } });
    expect(badNightOf([{ ...btc, maxLoss: '0' }], null)).toBeNull();
    expect(badNightOf([], null)).toBeNull();
  });

  it('counts with the worst day of each only when all of them are known', () => {
    const year = { down: '0.2', up: '0.4' };
    const two = [heldTrade('BTC'), heldTrade('ETH', { side: 'short', bareSize: '10' })];
    // 200 × 100 × 0.2 + 10 × 100 × 0.4
    expect(badNightOf(two, { BTC: year, ETH: year })?.cost).toBe('4400');
    // 2,000 + 10 × 100 × 0.1
    expect(badNightOf(two, { BTC: year, ETH: null })).toMatchObject({ cost: '2100', words: 'if each price moves 10% against you tonight' });
    expect(badNightOf([heldTrade('BTC')], { BTC: year })?.words).toBe('if BTC falls 20% tonight, as on its worst day this year');
  });
});
