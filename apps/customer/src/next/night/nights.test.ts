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

// Catches: the smallest positions of a large account that never move in the replay, and are said to have no past prices.
test('all of sixteen positions go through the nights', () => {
  const ids = ['BTC', 'ETH', 'DOGE', 'ARB', 'XYZ3', 'xyz:GOLD', 'xyz:SP500', 'xyz:NVDA', 'cash:TSLA', 'cash:GOLD', 'flx:OIL'];
  const all = [...ids, ...['a', 'b', 'c', 'd', 'e'].map((name) => `new:${name}`)];
  const facts = account().facts();
  const [place] = facts.places;
  const pos = all.map((market, i) => ({ ...place!.pos[0]!, market, size: parse(String(all.length - i)) }));
  const many = { ...facts, places: [{ ...place!, pos }], look: { ...facts.look, mark: () => parse('50000') } };
  const past = new Map(all.map((id) => [id, flat([0, 6, 12])]));
  expect(nightsOf(many, {}, past)).toMatchObject({ without: [], reading: [], read: { have: 16, of: 16 }, nights: [{}] });
  past.delete('new:e');
  expect(nightsOf(many, {}, past)).toMatchObject({ without: [], reading: ['new:e'], read: { have: 15, of: 16 }, nights: [] });
  past.set('new:e', []);
  expect(nightsOf(many, {}, past)).toMatchObject({ without: ['new:e'], reading: [], nights: [{}] });
});

// Catches: one coin listed yesterday that hides the nights on which a ring for another would have come too late.
test('a coin with a short past doesn’t hide that a ring for another came too late', () => {
  const x = account();
  x.cash = { '': 10_000 };
  x.held.push({ ...x.held[0]!, id: 'ETH', size: 0.1, mark: 50_000, book: [[49_999, 200]] });
  const facts = x.facts();
  const marks = judge(facts, NONE, { ears: true }).would;
  const crash = flat([0, 3, 6, 12]).map((c, i) => (i === 1 ? { ...c, low: parse('30000') } : c));
  const run = (young: PublicCandle[]) => nightsOf(facts, marks, new Map([['BTC', crash], ['ETH', young]])); // prettier-ignore
  expect(run(flat([0, 3, 6, 12]))).toMatchObject({ late: { BTC: 1 }, tried: 1, nights: [{}] });
  expect(run(flat([11, 12]))).toMatchObject({ late: { BTC: 1 }, tried: 1, nights: [] });
});
