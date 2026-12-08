import { describe, expect, it } from 'vitest';
import { stepOf } from '../trade/chart/chart-data';
import { countdownText, secondsToClose } from './candle-countdown';

const at = (iso: string) => Date.parse(iso);
const left = (open: string, interval: '5m' | '4h' | '1w', now: string) =>
  countdownText(secondsToClose(at(open), stepOf(interval), at(now)));

describe('the countdown to the next candle', () => {
  it.each([
    ['5m', '2026-12-03T08:05:00Z', '2026-12-03T08:05:28Z', '04:32'],
    ['4h', '2026-12-03T08:00:00Z', '2026-12-03T08:55:28Z', '3:04:32'],
    ['4h', '2026-12-03T08:00:00Z', '2026-12-03T11:55:28Z', '04:32'],
    // A venue's week opens on its own day, so the close is counted from the candle's open, never from the epoch's week.
    ['1w', '2026-11-30T00:00:00Z', '2026-11-30T20:56:00Z', '6d 03:04'],
    ['1w', '2026-11-30T00:00:00Z', '2026-12-06T20:55:28Z', '3:04:32'],
  ] as const)('a %s candle opened at %s, read at %s, closes in %s', (interval, open, now, words) => {
    expect(left(open, interval, now)).toBe(words);
  });

  it('counts the last second, then the next candle from its whole length, whether or not it has been read yet', () => {
    const open = '2026-12-03T08:05:00Z';
    expect(left(open, '5m', '2026-12-03T08:09:59.999Z')).toBe('00:01');
    expect(left(open, '5m', '2026-12-03T08:10:00Z')).toBe('05:00');
    expect(left(open, '5m', '2026-12-03T08:10:01Z')).toBe('04:59');
  });

  it('a candle whose open is just ahead of the clock has its whole length left', () => {
    expect(left('2026-12-03T08:05:00Z', '5m', '2026-12-03T08:04:59Z')).toBe('05:00');
  });
});
