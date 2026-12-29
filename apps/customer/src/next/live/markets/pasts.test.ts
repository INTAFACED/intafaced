import type { DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { expect, it } from 'vitest';
import { daysKept, slicesKept, slicesPacked } from './pasts';

const day = {
  firstDay: '2026-12-22T00:00:00.000Z',
  close: ['100', null, '104.5'],
  since: '2026-01-01T00:00:00.000Z',
  top: { at: '2026-06-01T00:00:00.000Z', price: '200' },
  weekAgo: { at: '2026-12-18T09:00:00.000Z', price: '99' },
};

// Catches: the picture of the market gone for as long as one answer is slow, and "a week" counted from another hour after a reload (25 Dec 2026).
it('keeps the days that are over to their last digit, and not the price of a week ago, whose hour moves on', () => {
  expect(daysKept(JSON.parse(JSON.stringify({ 'BTC-USDC': day })))).toEqual({ 'BTC-USDC': { ...day, weekAgo: null } });
  expect(daysKept({ 'BTC-USDC': { ...day, close: [100] } })).toBeNull();
  expect(daysKept('gone')).toBeNull();
});

const HALF = 1_800_000;
/** Fifty half hours up to now. `traded`: dollars in each. TEST figures. */
function line({ price = 0.012345678, traded = 10, readAt = Date.now() } = {}): DayLine {
  const all = <T>(one: (i: number) => T) => Array.from({ length: 50 }, (_, i) => one(i));
  const close = all((i) => (price * (1 + i / 1_000)).toFixed(9));
  const from = Math.floor(readAt / HALF) * HALF - 49 * HALF;
  return {
    readAt: new Date(readAt).toISOString(),
    openAt: all((i) => new Date(from + i * HALF).toISOString()),
    open: close,
    high: close.map((one) => `${one}9`),
    low: close.map((one) => one.slice(0, -1)),
    close,
    volume: all(() => (traded / price).toFixed(4)),
  };
}
const again = (all: Record<string, DayLine>) => slicesKept(JSON.parse(JSON.stringify(slicesPacked(all))));

// Catches: small charts that stand empty after a reload, or stand on a price of hours ago as if it were of now (#20003).
it('keeps the half hours to their last digit, and none that was read more than two hours ago', () => {
  const now = again({ 'BTC-PERP': line(), 'ETH-PERP': line({ readAt: Date.now() - 121 * 60_000 }) })!;
  expect(Object.keys(now)).toEqual(['BTC-PERP']);
  const [was, is] = [line({ readAt: Date.parse(now['BTC-PERP']!.readAt) }), now['BTC-PERP']!];
  expect(is).toEqual(was);
  expect(slicesKept({ 'BTC-PERP': { ...line() } })).toBeNull();
  const { 'BTC-PERP': short } = slicesPacked({ 'BTC-PERP': line() });
  expect(slicesKept({ 'BTC-PERP': { ...short, close: '1 2 3' } })).toBeNull();
  expect(slicesKept('gone')).toBeNull();
});
// Catches: a browser's small shelf filled up by four hundred markets, so that nothing else is kept on it (#20003).
it('keeps the markets that most is traded in, and stays small', () => {
  const all = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`T${i}-PERP`, line({ traded: 1_000 + i })]));
  const kept = slicesPacked(all);
  expect(Object.keys(kept)).toHaveLength(80);
  expect(kept).toHaveProperty('T399-PERP');
  expect(kept).not.toHaveProperty('T0-PERP');
  expect(JSON.stringify(kept).length).toBeLessThan(300_000);
});
