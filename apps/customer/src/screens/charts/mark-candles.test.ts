import { describe, expect, it } from 'vitest';
import { barsFromRows } from '../trade/chart/candles';
import { markRows } from './mark-candles';

const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();

describe('mark bars (J-charts-desk-01 #6)', () => {
  it('one bar per bucket: the first, highest, lowest and last mark published in it, in time order', () => {
    const t0 = 1_700_000_040_000 - (1_700_000_040_000 % MIN);
    const rows = markRows(
      [
        { sampledAt: at(t0 + 50_000), price: '60010' },
        { sampledAt: at(t0 + 1_000), price: '60000' },
        { sampledAt: at(t0 + 20_000), price: '59990.5' },
        { sampledAt: at(t0 + MIN + 5_000), price: '60001' },
      ],
      MIN,
    );
    expect(rows).toEqual([
      [t0, '60000', '60010', '59990.5', '60010', '0'],
      [t0 + MIN, '60001', '60001', '60001', '60001', '0'],
    ]);
  });

  it('a bucket with no new mark holds the one before it, and a mark older than the window opens it', () => {
    const now = 1_700_000_000_000 - (1_700_000_000_000 % MIN);
    const rows = markRows([{ sampledAt: at(now - 100 * MIN), price: '60000' }], MIN);
    const bars = barsFromRows(rows, '1m', now, 3);
    expect(bars.map((b) => [b.t, b.c])).toEqual([
      [now - 2 * MIN, '60000'],
      [now - MIN, '60000'],
      [now, '60000'],
    ]);
  });

  it('no samples, no bars: never a price of ours', () => {
    expect(markRows([], MIN)).toEqual([]);
  });
});
