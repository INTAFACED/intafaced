import { describe, expect, it } from 'vitest';
import { candleLadder, RANGES, type RangeSpec } from './ranges';

describe('range pills (UI-SPEC 5.5)', () => {
  it('never ask the service for more than its 1000-candle cap', () => {
    for (const range of RANGES) expect(range.limit).toBeLessThanOrEqual(1000);
  });
  it('step to finer candles for a market younger than the range, never to coarser ones', () => {
    const names = (id: RangeSpec['id']) => candleLadder(id).map((spec) => `${spec.interval}x${spec.limit}`);
    expect(names('1D')).toEqual(['5mx288']);
    expect(names('1W')).toEqual(['1hx168', '5mx288']);
    expect(names('6M')).toEqual(['1dx180', '4hx180', '1hx168', '5mx288']);
    expect(names('1Y')).toEqual(['1dx365', '4hx180', '1hx168', '5mx288']);
    expect(names('All')).toEqual(['1wx260', '1dx365', '4hx180', '1hx168', '5mx288']);
  });
});
