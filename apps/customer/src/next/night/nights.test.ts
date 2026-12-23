// @vitest-environment node
import type { PublicCandle } from '@intafaced/account-reader';
import { expect, test } from 'vitest';
import { NONE, judge } from './judge';
import { nightsOf } from './nights';
import { Exchange, NOW } from './storm.testkit';
import { DAY, HOUR, parse, type Amount } from './sums';

const START = Math.floor(NOW / HOUR) * HOUR - DAY;
const flat = (hours: readonly number[], price: Amount = parse('50000')): PublicCandle[] =>
  hours.map((hour) => ({ openMs: START + hour * HOUR, open: price, high: price, low: price, close: price }));
function account(own: number | null = null): Exchange {
  const x = new Exchange('person');
  const entry = own === null ? 50_000 : 40_000;
  const book: [number, number][] = [[49_999, 200]];
  x.held = [{ id: 'BTC', size: 1, mark: 50_000, entry, leverage: 10, shared: own === null, own: own ?? 0, funding: 0, book }];
  x.cash = { '': 20_000 };
  return x;
}
const nights = (x: Exchange, candles: PublicCandle[]) => {
  const facts = x.facts();
  return nightsOf(facts, judge(facts, NONE, { ears: true }).would, new Map([['BTC', candles]]));
};

test('hours that were never read are no quiet night, and an hour in which nobody traded is', () => {
  expect(nights(account(), flat([0])).nights).toHaveLength(0);
  expect(nights(account(), flat([0, 1, 2, 3])).nights).toHaveLength(0);
  expect(nights(account(), flat([0, 1, 5, 12])).nights).toHaveLength(1);
});

test('a winner with margin of its own earns nothing while the price stands still', () => {
  // All of its own money is out, and only its profit stands behind it.
  const [night] = nights(account(-4_000), flat([0, 6, 12])).nights;
  expect(night!.end).toBe('0');
  expect(night!.path.every((x) => x === 0)).toBe(true);
});
