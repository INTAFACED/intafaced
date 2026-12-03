import { expect, it } from 'vitest';
import type { VenueCandle } from '../../../features/trade/venue-api';
import { averageSwing, averageVolume, largestMoves, rangeOf, spanOf } from './asset-figures';

const day = (open: string, high: string, low: string, close: string, volume: string): VenueCandle => ({
  openAt: '2026-12-01T00:00:00Z',
  openPrice: open,
  highPrice: high,
  lowPrice: low,
  closePrice: close,
  baseVolume: volume,
});
/** Three whole days, then today's, still open. */
const DAYS = [
  day('100', '120', '90', '110', '10'),
  day('110', '115', '88', '99', '20'),
  day('99', '108.9', '99', '99', '30'),
  day('99', '500', '1', '400', '9000'),
];

it('places the price between the range it stands in, and stretches the range to hold it', () => {
  expect(rangeOf('90', '120', '109.41')).toEqual({ low: '90', high: '120', at: '64.7' });
  expect(rangeOf('90', '120', '130')).toEqual({ low: '90', high: '130', at: '100.0' });
  expect(rangeOf('90', '90', '90')).toEqual({ low: '90', high: '90', at: null });
  expect(rangeOf('90', '120', null)).toEqual({ low: '90', high: '120', at: null });
  expect(rangeOf(null, '120', '100')).toBeNull();
});

it('averages whole days only, and says nothing where the venue has fewer than asked', () => {
  expect(averageVolume(DAYS, 2)).toBe('25');
  expect(averageVolume(DAYS, 3)).toBe('20');
  expect(averageVolume(DAYS, 4)).toBeNull();
  // 30/100 and 27/110 and 9.9/99.
  expect(averageSwing(DAYS, 1)).toBe('0.1');
  expect(largestMoves(DAYS)).toEqual({ rise: '0.1', fall: '-0.1' });
  expect(largestMoves([])).toEqual({ rise: null, fall: null });
  expect(spanOf(DAYS)).toEqual({ low: '1', high: '500' });
  expect(spanOf([])).toEqual({ low: null, high: null });
});
