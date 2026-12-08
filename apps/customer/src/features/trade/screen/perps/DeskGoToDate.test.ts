// J-charts-desk-01 #5 on the desk: the date a person picks lands on the candle open at that moment, never a later one.
import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { candleAt, pickedDate } from './DeskGoToDate';

const H = 3_600_000;
const bar = (t: number): Candle => ({ t, o: '1', h: '1', l: '1', c: '1', v: '1', filled: false });
const hours = [10, 11, 12, 13].map((n) => bar(n * H));

describe('go to date on the desk chart', () => {
  it('lands on the candle open at that moment', () => {
    expect(candleAt(hours, 11 * H)).toBe(hours[1]);
    expect(candleAt(hours, 11.5 * H)).toBe(hours[1]);
    expect(candleAt(hours, 20 * H)).toBe(hours[3]);
  });
  it('lands on none before the first candle', () => {
    expect(candleAt(hours, 9 * H)).toBeNull();
    expect(candleAt([], 9 * H)).toBeNull();
  });
  it('reads a picked date, and nothing from a blank or broken field', () => {
    expect(pickedDate('2026-12-01T10:30')).toBe(new Date('2026-12-01T10:30').getTime());
    expect(pickedDate('')).toBeNull();
    expect(pickedDate(null)).toBeNull();
    expect(pickedDate('not a date')).toBeNull();
  });
});
