import { describe, expect, it } from 'vitest';
import { candlePlaces, type Candle } from './b2-charts.js';

const candle = (at: number, open: string, close: string, extra: Partial<Candle> = {}): Candle => ({
  key: String(at),
  at,
  open,
  high: '3',
  low: '1',
  close,
  ...extra,
});

describe('candles', () => {
  it('places candles at their own time on a window, so a quiet stretch is a gap', () => {
    const window = { start: 0, seconds: 600, width: 60 };
    const [a, b] = candlePlaces([candle(0, '1', '2'), candle(300, '2', '1')], window);
    // A 600-unit-wide chart over 600 s: the candle at 300 s sits half way across, after a gap.
    expect(a!.x).toBe(30);
    expect(b!.x).toBe(330);
    expect(b!.body.width).toBe(36);
  });

  it('puts the highest high at the top and the lowest low at the bottom, and keeps a flat body visible', () => {
    const [p] = candlePlaces([{ key: 'a', open: '2', high: '3', low: '1', close: '2' }]);
    expect(p!.wick.y1).toBeLessThan(p!.wick.y2);
    expect(p!.body.height).toBe(1);
    // A single price with no range still draws inside the chart.
    const [flat] = candlePlaces([{ key: 'b', open: '5', high: '5', low: '5', close: '5' }]);
    expect(Number.isFinite(flat!.wick.y1)).toBe(true);
  });
});
