import { expect, it } from 'vitest';
import { advance, difference, precision, scaleModel } from './scale-model';

const points = (values: (string | null)[]) => values.map((value, time) => ({ time, at: String(time), value }));
// Catches: a net deposit being painted as performance and a flat final balance being reported as zero profit.
it('keeps deposits and withdrawals neutral and movement distinct from cumulative performance', () => {
  const balance = scaleModel(points(['0', '0', '1000', '800', '800']), 'balance', { width: 400, chartValue: Number });
  expect(balance?.signal).toBeNull();
  expect(balance?.activity.map((r) => r.amount)).toEqual([null, '0', '1000', '200', '0']);
  expect(difference('800', '800')).toBe('0');
  expect(difference('-200', '-100')).toBe('100');
  expect(scaleModel(points(['0', '-200', '-100']), 'pnl', { width: 400, chartValue: Number })?.signal).toBe(8);
});
// Catches: missing valuation silently connected before density grouping.
it('never crosses a missing valuation and retains exact extrema at display density', () => {
  const model = scaleModel(points(['0', '1', '3', '2', null, '10', '12', '10']), 'balance', { width: 3, chartValue: Number });
  expect(model?.paths).toHaveLength(2);
  expect(model?.activity.map((r) => [r.from, r.to, r.amount])).toEqual([
    [0, 3, '2'],
    [5, 7, '0'],
  ]);
  expect(model?.high).toBe('12');
  expect(model?.nearest(570)).toBe(4);
  expect(scaleModel(points([null, null]), 'balance', { width: 300, chartValue: Number })).toBeNull();
  expect(difference('100000000000.000000000000000001', '100000000000.000000000000000002')).toBe('0.000000000000000001');
});
// Catches: interpolating through a missing hourly bar or fabricating a timeline for close-only quotes.
it('preserves elapsed time, OHLC, zero volume and missing volume independently', () => {
  const model = scaleModel(
    [
      { time: 0, at: '0', open: '8', value: '10', high: '12', low: '7', volume: '0' },
      { time: 1, at: '1', value: '11' },
      { time: 4, at: '4', value: '9' },
    ],
    'market',
    { width: 400, interval: 1, chartValue: Number },
  );
  expect(model?.paths).toHaveLength(2);
  expect(model?.x(1)).toBe(250);
  expect(model?.signal).toBe(model?.y('8'));
  expect(model?.low).toBe('7');
  expect(model?.high).toBe('12');
  expect(model?.activity.map((r) => r.amount)).toEqual(['0', null, null]);
  const ordinal = scaleModel(
    [
      { at: '1', value: '1' },
      { at: '2', value: '2' },
    ],
    'market',
    { width: 320, chartValue: Number },
  );
  expect(ordinal?.signal).toBeNull();
  expect(ordinal?.paths.map((r) => r.area)).toEqual(['', '']);
});
// Catches: flat nonzero P&L putting zero at 50% (painting loss green or hiding sign) and invisible isolated marks.
it('places flat signed reference outside the domain and sizes discrete marks within spacing and plot edges', () => {
  const flatLoss = scaleModel(points(['-500', '-500']), 'pnl', { width: 400, chartValue: Number });
  const flatGain = scaleModel(points(['500', '500']), 'pnl', { width: 400, chartValue: Number });
  const flatZero = scaleModel(points(['0', '0']), 'pnl', { width: 400, chartValue: Number });
  const flatBal = scaleModel(points(['500', '500']), 'balance', { width: 400, chartValue: Number });
  expect(flatLoss?.flat).toBe(true);
  expect(flatLoss?.y('-500')).toBe(50);
  expect(flatLoss?.signal).toBe(0);
  expect(flatLoss?.hasAbove).toBe(false);
  expect(flatGain?.y('500')).toBe(50);
  expect(flatGain?.signal).toBe(100);
  expect(flatGain?.allAbove).toBe(true);
  expect(flatZero?.y('0')).toBe(50);
  expect(flatZero?.signal).toBe(50);
  expect(flatZero?.hasAbove).toBe(false);
  expect(flatBal?.signal).toBeNull();
  const equalHigh = scaleModel(
    [
      { at: '0', time: 0, open: '4.5795', value: '4.5795' },
      { at: '1', time: 1000, open: '4.5795', value: '4.5342' },
    ],
    'market',
    { width: 400, chartValue: Number },
  )!;
  expect(equalHigh.hasAbove).toBe(false);
  const mixedPeak = scaleModel(
    [
      { at: '0', time: 0, open: '100', value: '100' },
      { at: '1', time: 1000, open: '100', value: '100' },
      { at: '2', time: 2000, open: '100', value: '90' },
      { at: '3', time: 3000, open: '90', value: '110' },
    ],
    'market',
    { width: 400, chartValue: Number },
  )!;
  expect(mixedPeak.hasAbove).toBe(true);
  expect(mixedPeak.allAbove).toBe(false);
  expect(mixedPeak.paths[0]?.gain).toBe('M666.7 92 L1000 8');
  expect(scaleModel(points(['10', '20']), 'market', { width: 400, chartValue: Number, baseline: null })?.signal).toBeNull();

  const untimed = Array.from({ length: 24 }, (_, i) => ({ at: String(i + 1), value: String(100 + i) }));
  const compact = scaleModel(untimed, 'market', { width: 64, chartValue: Number })!;
  const featured = scaleModel(untimed, 'market', { width: 360, chartValue: Number })!;
  for (const [m, w, loPx, hiPx] of [
    [compact, 64, 1.5, 2],
    [featured, 360, 4, 6],
  ] as const) {
    for (let i = 0; i < m.paths.length; i++) {
      const mk = m.paths[i]!.mark!;
      const px = ((mk.x2 - mk.x1) / 1000) * w;
      expect(px).toBeGreaterThanOrEqual(loPx);
      expect(px).toBeLessThanOrEqual(hiPx);
      expect(mk.x1).toBeGreaterThanOrEqual(0);
      expect(mk.x2).toBeLessThanOrEqual(1000);
      if (i > 0) expect(mk.x1).toBeGreaterThan(m.paths[i - 1]!.mark!.x2);
    }
  }
});
// Catches: sudden position jumps on vertical travel and returning from fine control.
it('integrates horizontal travel at a density-dependent speed', () => {
  expect(advance(82, { dx: 0, oldY: 0, newY: 125 }, 180)).toBe(82);
  expect(advance(82, { dx: 32, oldY: 125, newY: 125 }, 180)).toBe(84);
  expect(advance(84, { dx: 0, oldY: 125, newY: 0 }, 180)).toBe(84);
  expect(advance(84, { dx: 32, oldY: 0, newY: 0 }, 180)).toBe(116);
  expect(precision(120, 6)).toBe(2);
});

// Catches: cumulative rounding drift or a relative line continuing across a valuation gap.
it('keeps dense foil coordinates on their readings and restarts after a gap', () => {
  const model = scaleModel(points(['1', '1', '1', '1', null, '1', '1']), 'balance', { width: 390, chartValue: Number });
  expect(model?.paths.map((p) => p.crest)).toEqual(['M0 50l166.7 0l166.6 0L500 50', 'M833.3 50L1000 50']);
});
