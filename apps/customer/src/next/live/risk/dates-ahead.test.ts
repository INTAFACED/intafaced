import { expect, it } from 'vitest';
import type { Known, Live, Market, Order, Position } from '../../plug';
import type { BigDates } from '../../plug/big-dates';
import type { Leaving, Walk } from '../../plug/waits';
import { withDates } from './dates-ahead';

const NOW = Date.parse('2027-01-13T04:00:00Z');
const of = <T>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => {} }),
  live = <T>(value: T): Live<T> => of({ is: 'known', value, at: NOW });
const go: Walk = { is: 'go', words: 'You can go', line: 'Every stop holds.', fix: null };
const leaving: Leaving = { words: '', stays: { stops: 1, targets: 0, orders: 0 }, ends: 0, bare: [], fix: null, walk: go };
const all: BigDates = {
  dates: [{ kind: 'cpi', at: NOW + 9.5 * 3_600_000, source: 'omb', was: null, gone: false }],
  sources: [{ id: 'omb', name: 'US budget office', url: 'https://x.example', state: 'read', readAt: NOW, yearly: true, until: NOW }],
};
const BTC = { id: 'BTC-PERP', base: 'BTC', group: 'crypto' } as Market;
const walk = (dates: Live<BigDates | null>, positions: readonly Position[], orders: readonly Order[] = []): Walk | undefined => {
  const now = withDates(live(leaving), { dates, markets: live([BTC]), positions: live(positions), orders: live(orders) }, () => NOW).read();
  return 'value' in now ? now.value.walk : undefined;
};
const trade = { market: 'BTC-PERP' } as Position;

// Catches: a date that turns a yes into a no, or a no into a yes.
it('it is said beside the verdict, which stays what it was', () => {
  const { ahead, ...rest } = walk(live(all), [trade])!;
  expect(rest).toEqual(go);
  expect(ahead).toMatch(/^US inflation \(CPI\) is due (?:today|tomorrow) at \d\d:30\.$/);
  expect(walk(live(all), [], [{ market: 'BTC-PERP' } as Order])?.ahead).toBe(ahead);
});
it('not for somebody who holds nothing, and not where nobody publishes dates', () => {
  expect(walk(live(all), [])).toEqual(go);
  expect(walk(live<BigDates | null>(null), [trade])).toEqual(go);
});
it('dates that can’t be read are said, and while they are read the answer is asked again soon', () => {
  expect(walk(of({ is: 'unknown', why: 'x' }), [trade])?.ahead).toBe('Big dates can’t be read right now.');
  expect(walk(of({ is: 'loading' }), [trade])).toEqual({ ...go, soon: true });
});
