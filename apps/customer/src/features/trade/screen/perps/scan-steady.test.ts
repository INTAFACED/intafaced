import { expect, it } from 'vitest';
import { steadyOrder } from './scan-steady';
import { ageOf, shortAmount } from './scan-words';
import { atMark } from './scan-universe';
import type { VenueMarket } from '../../venue-api';
import type { TickerRow } from '../../../../data';

// Catches: a row that jumps or a new match that is dropped while the order is held under the pointer.
it('a held order keeps every row where it is, adds new matches at the end and drops only a market no longer listed', () => {
  const listed = new Set(['A', 'B', 'C', 'D']);
  expect(steadyOrder(['A', 'B', 'GONE', 'C'], ['D', 'C', 'A'], listed)).toEqual(['A', 'B', 'C', 'D']);
});

// Catches: an age of 0 seconds, or one in the wrong unit, beside a figure the trader judges by it.
it('says an age in the unit a person reads, never below a second', () => {
  expect(ageOf(10_000, 9_000)).toEqual({ key: 'seconds', count: '1' });
  expect(ageOf(0, 59_000)).toEqual({ key: 'seconds', count: '59' });
  expect(ageOf(0, 125_000)).toEqual({ key: 'minutes', count: '2' });
  expect(ageOf(0, 7_300_000)).toEqual({ key: 'hours', count: '2' });
});

// Catches: a filter of 1,234,567 shown as 1.23M, so the chip states another bound than the one applied.
it('writes an amount short only when nothing is lost', () => {
  expect(['10000000', '2550000', '2000', '1234567', '0.5', '999', '1000000000'].map(shortAmount)).toEqual([
    '10M',
    '2.55M',
    '2K',
    '1,234,567',
    '0.5',
    '999',
    '1B',
  ]);
});

// Catches: a price and a day's change that disagree in one row, because one moved on and the other waited for the next read.
it('the 24 h change follows the mark between two reads of the day’s figures, and stays the venue’s own without an opening price', () => {
  const at = (value: string) => ({ symbol: 'BTC-PERP', mark: { known: true, value } }) as VenueMarket;
  const read = { symbol: 'BTC-PERP', open24h: '100', changePct24h: '0.02' } as TickerRow;
  expect(atMark(at('110'), read)).toMatchObject({ last: '110', changePct24h: '0.1', change24h: '10' });
  expect(atMark(at('110'), { ...read, open24h: null }).changePct24h).toBe('0.02');
  expect(atMark({ symbol: 'BTC-PERP', mark: { known: false } } as VenueMarket, undefined)).toMatchObject({
    last: null,
    changePct24h: null,
  });
});
