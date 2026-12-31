import { expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { begins, heard } from '@intafaced/follow-sum';
import { keptLive, readLive, type Live } from './live.js';

const $ = parseAmount;
const opened = heard(
  begins($('0'), 1, $('100')),
  { side: 'buy', price: $('100'), size: $('2'), before: $('0'), atMs: 2, theirMoney: $('1000'), came: $('0') },
  1,
);
const live: Live = {
  sinceMs: 1,
  readMs: 2,
  n: 1,
  theirMoney: $('1000'),
  emptySinceMs: null,
  coins: new Map([['ETH', { ...opened, want: $('0.5'), meant: $('0.7') }]]),
  prices: new Map([['ETH', $('100')]]),
  known: new Map([['a', 2]]),
  gaveUp: new Map([['BTC', 2]]),
  unexplained: new Map([['SOL', 2]]),
};

it('reads back all it wrote down', () => {
  expect(readLive(JSON.parse(JSON.stringify(keptLive(live))))).toEqual(live);
});

it('reads what an earlier version wrote down: what it did not know counts as nothing lost', () => {
  const kept = keptLive(live);
  const old = { ...kept, coins: kept.coins.map(([coin, one]) => [coin, { ...Object(one), meant: undefined }]) };
  expect(readLive(JSON.parse(JSON.stringify(old))).coins.get('ETH')).toMatchObject({ want: $('0.5'), meant: $('0') });
});
