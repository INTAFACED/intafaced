import { describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { showKeptView, viewIntoThePast } from './kept-view';

const T0 = 1_700_006_400;
const candles = (minutes: number, count: number, from = T0): Candle[] =>
  Array.from({ length: count }, (_, i) => ({ t: (from + i * minutes * 60) * 1000, o: '1', h: '1', l: '1', c: '1', v: '1', filled: false }));

function scaleOf(bars: readonly Candle[], range: { from: number; to: number }) {
  const at = (time: unknown) => bars.findIndex((bar) => bar.t / 1000 === time);
  const kept = { range, newest: false };
  const scale: Parameters<typeof showKeptView>[0] = {
    getVisibleLogicalRange: () => kept.range,
    getVisibleRange: () => ({
      from: bars[Math.max(0, kept.range.from)]!.t / 1000,
      to: bars[Math.min(bars.length - 1, kept.range.to)]!.t / 1000,
    }),
    setVisibleLogicalRange: (next: { from: number; to: number }) => void (kept.range = next),
    timeToIndex: (time: unknown) => (at(time) < 0 ? null : at(time)),
    scrollToRealTime: () => void (kept.newest = true),
    applyOptions: () => undefined,
  };
  return { scale, kept };
}

describe('the view a chart keeps when its interval changes', () => {
  // Catches: a chart scrolled back to last week jumping to now, or to another day, when the interval changes; candle positions are plain numbers, so types pass.
  it('stays on the time the trader scrolled back to, with as many candles across', () => {
    const five = candles(5, 300);
    const view = viewIntoThePast(scaleOf(five, { from: 100, to: 180 }).scale, five);
    const fifteen = candles(15, 300, T0 - 200 * 15 * 60);
    const { scale, kept } = scaleOf(fifteen, { from: 220, to: 300 });
    showKeptView(scale, view, fifteen);
    expect(kept).toEqual({ newest: false, range: { from: 260 - 80, to: 260 } });
    expect(fifteen[260]!.t).toBe(five[180]!.t);
  });

  // Catches: a live chart pinned to an old candle after an interval change, so a trader reads an old price as the current one; the scrolled-back case above takes the other branch.
  it('stays at the newest candle when the trader was there', () => {
    const five = candles(5, 300);
    expect(viewIntoThePast(scaleOf(five, { from: 219, to: 304 }).scale, five)).toBeNull();
    const { scale, kept } = scaleOf(five, { from: 0, to: 80 });
    showKeptView(scale, null, five);
    expect(kept.newest).toBe(true);
  });

  // Catches: the newest candle under the order tags after an interval change, or a margin measured at the old candle width; the library's own jump to the newest counts its margin in candles and no type says so.
  it('keeps a margin given in pixels at the newest candle, at the width the candles open with', () => {
    const five = candles(5, 300);
    const { scale, kept } = scaleOf(five, { from: 0, to: 80 });
    const applied: unknown[] = [];
    const inPixels = { ...scale, options: () => ({ rightOffsetPixels: 90 }), applyOptions: (next: unknown) => void applied.push(next) };
    showKeptView(inPixels, null, five, 7.2);
    showKeptView(inPixels, null, five);
    expect(applied).toEqual([{ barSpacing: 7.2, rightOffsetPixels: 90 }, { rightOffsetPixels: 90 }]);
    expect(kept.newest).toBe(false);
  });

  // Catches: an empty chart when the shorter interval holds no candle as old as the view; the library accepts such a view without an error.
  it('goes to the newest candle when the shorter interval does not reach back that far', () => {
    const five = candles(5, 300);
    const view = viewIntoThePast(scaleOf(five, { from: 0, to: 60 }).scale, five);
    const one = candles(1, 300, T0 + 1200 * 60);
    const { scale, kept } = scaleOf(one, { from: 0, to: 80 });
    showKeptView(scale, view, one);
    expect(kept.newest).toBe(true);
  });
});
