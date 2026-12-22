import { expect, it } from 'vitest';
import { intervalFrom } from '../shared/chart-intervals';
import { builtBars } from './built-candles';
import type { OhlcvRow } from './derive';

const at = (iso: string) => Date.parse(`${iso}Z`);
const row = (iso: string, o: string, h: string, l: string, c: string, v: string): OhlcvRow => [at(iso), o, h, l, c, v];
const drawn = (rows: readonly OhlcvRow[], interval: '7m' | '3d' | '1M', now: string) =>
  builtBars(rows, interval, at(now)).map((b) => [new Date(b.t).toISOString().slice(0, 16), b.o, b.h, b.l, b.c, b.v, b.filled]);

// Catches: a trader's own interval drawn with a wrong open time, high or volume (a 7-minute candle running over midnight, a month of 30 days, a first candle with half its minutes, a sum rounded as a float), so an order rests on a candle nobody else sees; types pass every one of them.
it('builds 7 minutes, 3 days and a month from the shorter candles, each opening where the venue opens it', () => {
  const minutes = [
    row('2026-12-21T23:49', '9', '99', '1', '9', '5'),
    row('2026-12-21T23:55', '10', '12', '9.5', '11', '0.1'),
    row('2026-12-21T23:59', '11', '11.5', '10', '10.5', '0.2'),
    row('2026-12-22T00:00', '20', '20', '20', '20', '1'),
    row('2026-12-22T00:15', '21', '22', '19', '19.5', '2'),
  ];
  expect(drawn(minutes, '7m', '2026-12-22T00:22')).toEqual([
    ['2026-12-21T23:55', '10', '12', '9.5', '10.5', '0.3', false],
    ['2026-12-22T00:00', '20', '20', '20', '20', '1', false],
    ['2026-12-22T00:07', '20', '20', '20', '20', '0', true],
    ['2026-12-22T00:14', '21', '22', '19', '19.5', '2', false],
    ['2026-12-22T00:21', '19.5', '19.5', '19.5', '19.5', '0', true],
  ]);
  const days = [
    row('2026-10-31T00:00', '1', '1', '1', '1', '1'),
    row('2026-11-01T00:00', '2', '5', '2', '3', '10'),
    row('2026-11-30T00:00', '3', '4', '1.5', '2', '20'),
    row('2026-12-21T00:00', '7', '8', '6', '7.5', '30'),
  ];
  expect(drawn(days, '1M', '2026-12-22T00:00')).toEqual([
    ['2026-11-01T00:00', '2', '5', '1.5', '2', '30', false],
    ['2026-12-01T00:00', '7', '8', '6', '7.5', '30', false],
  ]);
  expect(drawn(days.slice(-1), '3d', '2026-12-22T00:00')).toEqual([['2026-12-21T00:00', '7', '8', '6', '7.5', '30', false]]);
  expect(['7', '60m', '24h', '7d', '1M', '1m', '241m', '25h', '0d', 'x'].map(intervalFrom)).toEqual([
    '7m',
    '1h',
    '1d',
    '1w',
    '1M',
    '1m',
    null,
    null,
    null,
    null,
  ]);
});
