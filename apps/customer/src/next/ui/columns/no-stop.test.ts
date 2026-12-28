import { describe, expect, it } from 'vitest';
import type { Account, Danger, Position } from '../../plug.ts';
import { mostLost, withoutOne, withoutStop } from './no-stop.ts';

const risk = (over: Partial<Danger>): Danger => ({
  kind: 'no stop',
  market: 'BTC-PERP',
  words: 'TEST',
  cost: '2613.4',
  when: 'if it falls 16.3%',
  fix: null,
  ...over,
});
const trade = { market: 'BTC-PERP', value: '15106.01', coin: false };

// Catches: "you can lose all of it: $15,106.01" in an account that holds $2,630: the size of a trade said as its loss.
it('says what a trade can lose, as Home does, and never its size', () => {
  expect(withoutStop([risk({ market: 'ETH-PERP', cost: '1' }), risk({})], trade)).toBe(
    'Without an auto-sell you can lose about $2,613.40 if it falls 16.3%.',
  );
  expect(withoutStop([risk({})], { ...trade, side: 'short' })).toBe(
    'Without an auto-close you can lose about $2,613.40 if it falls 16.3%.',
  );
  expect(withoutOne([risk({ when: 'at worst, if it falls 16.3%' })], trade)).toBe('you can lose about $2,613.40 if it falls 16.3%');
  expect(withoutOne([], trade)).not.toContain('15,106');
  for (const unknown of [null, [], [risk({ cost: null })]]) {
    expect(withoutStop(unknown, trade)).toContain('isn’t known');
    expect(withoutStop(unknown, trade)).not.toContain('15,106');
  }
  expect(withoutStop([], { market: 'SOL-USDC', value: '820.5', coin: true })).toBe('Without an auto-sell you can lose all of it: $820.50.');
});

describe('the most a trade can cost from now on, worked out by hand', () => {
  const account = (equity: string, over: Partial<Account> = {}) => ({ equity, ...over }) as Account;
  const open = (market: string, marginMode: 'cross' | 'isolated', margin: string, profit: string) =>
    ({ market, marginMode, margin, profit }) as Position;
  const btc = open('BTC-PERP', 'cross', '700', '0');
  // 200 set aside for it and 50 of that lost: 150 can still go
  const eth = open('ETH-PERP', 'isolated', '200', '-50');
  const tsla = open('xyz:TSLA-PERP', 'isolated', '300', '100');

  it('cross alone: all there is', () => {
    expect(mostLost(account('2630.5'), 'BTC-PERP', [btc])).toBe('-2630.5');
    expect(mostLost(account('2630.5'), 'BTC-PERP', [btc, open('SOL-PERP', 'cross', '100', '-20')])).toBe('-2630.5');
  });

  // Catches: 200 said where 150 is left, and 300 where the profit of 100 can go as well.
  it('isolated: 200 − 50 = 150, and 300 + 100 = 400', () => {
    expect(mostLost(account('1000'), 'ETH-PERP', [btc, eth, tsla])).toBe('-150');
    expect(mostLost(account('1000'), 'xyz:TSLA-PERP', [btc, eth, tsla])).toBe('-400');
    // more was taken out than put in, and none of it is left
    expect(mostLost(account('1000'), 'ETH-PERP', [open('ETH-PERP', 'isolated', '-300', '100')])).toBe('0');
  });

  // Catches: "−$1,000" for a trade that can cost 850, because the 150 behind the isolated one were counted behind it as well.
  it('cross beside isolated ones: 1,000 − 150 = 850, and − 400 of a stock on the same balance = 450', () => {
    expect(mostLost(account('1000'), 'BTC-PERP', [btc, eth])).toBe('-850');
    expect(mostLost(account('1000'), 'BTC-PERP', [btc, eth, tsla])).toBe('-450');
  });

  it('a new one, in a market where nothing is open: the same 850', () => {
    expect(mostLost(account('1000'), 'SOL-PERP', [btc, eth])).toBe('-850');
    expect(mostLost(account('1000'), 'xyz:NVDA-PERP', [btc, eth])).toBe('-850');
  });

  it('never more than there is, also while the trades can’t be read or the figures don’t fit together', () => {
    for (const unread of [null, undefined]) expect(mostLost(account('1000'), 'BTC-PERP', unread)).toBe('-1000');
    expect(mostLost(account('100'), 'BTC-PERP', [btc, eth])).toBe('-100');
    expect(mostLost(account('-5'), 'BTC-PERP', [btc])).toBe('0');
  });

  it('says nothing where nobody knows what the account is worth, or what lies behind a list with money of its own', () => {
    expect(mostLost(null, 'BTC-PERP', [btc])).toBeNull();
    expect(mostLost(account('1000', { unread: ['equity'] }), 'BTC-PERP', [btc])).toBeNull();
    expect(mostLost(account('1000', { apart: true }), 'xyz:NVDA-PERP', [btc])).toBeNull();
    // what is isolated in the stocks took nothing from the 1,000 of the crypto list: 1,000 − 150
    expect(mostLost(account('1000', { apart: true }), 'BTC-PERP', [btc, eth, tsla])).toBe('-850');
  });
});
