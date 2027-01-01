import { describe, expect, it } from 'vitest';
import type { Account, Danger, Dec, Position } from '../../plug.ts';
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
    'Without a stop loss you can lose about $2,613.40 if it falls 16.3%.',
  );
  expect(withoutStop([risk({})], { ...trade, side: 'short' })).toBe('Without a stop loss you can lose about $2,613.40 if it falls 16.3%.');
  expect(withoutOne([risk({ when: 'at worst, if it falls 16.3%' })], trade)).toBe('you can lose about $2,613.40 if it falls 16.3%');
  expect(withoutOne([], trade)).not.toContain('15,106');
  for (const unknown of [null, [], [risk({ cost: null })]]) {
    expect(withoutStop(unknown, trade)).toContain('isn’t known');
    expect(withoutStop(unknown, trade)).not.toContain('15,106');
  }
  expect(withoutStop([], { market: 'SOL-USDC', value: '820.5', coin: true })).toBe('Without a stop loss you can lose all of it: $820.50.');
});

describe('the most a trade can cost from now on, worked out by hand', () => {
  const account = (equity: string) => ({ equity }) as Account;
  // 1,000 of its own for crypto, and what the list of the stocks is worth in dollars, at the rate of the coin that it counts in
  const lists = (stocks: Dec | null, rate: Dec | null) => {
    const none = { free: null, marginUsed: null };
    const own = [
      { list: '', rate: '1', equity: '1000', ...none },
      { list: 'xyz', rate, equity: stocks, ...none },
    ];
    return { equity: '1000', together: { equity: null, ...none, lists: own } } as Partial<Account> as Account;
  };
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
    expect(mostLost({ ...account('1000'), equity: null }, 'BTC-PERP', [btc])).toBeNull();
    expect(mostLost(lists(null, null), 'xyz:NVDA-PERP', [btc])).toBeNull();
    expect(mostLost(lists('995', null), 'xyz:NVDA-PERP', [btc, tsla])).toBeNull();
  });

  // Catches: the money of one list counted behind a trade in another, and units of another dollar coin taken off dollars.
  it('lists with money of their own: 1,000 − 150 = 850 of crypto; 995 − 400 at 0.995 = 597 of stocks, and 400 at 0.995 = 398 for the isolated one', () => {
    const a = lists('995', '0.995');
    expect(mostLost(a, 'BTC-PERP', [btc, eth, tsla])).toBe('-850');
    expect(mostLost(a, 'xyz:NVDA-PERP', [btc, eth, tsla])).toBe('-597');
    // Catches: 400 of that coin written as $400.
    expect(mostLost(a, 'xyz:TSLA-PERP', [btc, eth, tsla])).toBe('-398');
    expect(mostLost(lists('995', null), 'xyz:TSLA-PERP', [btc, eth, tsla])).toBeNull();
    // unread trades: never more than what is in the market's own list
    expect(mostLost(a, 'xyz:NVDA-PERP', null)).toBe('-995');
  });
});
