import { describe, expect, it } from 'vitest';
import type { Line } from '../../plug/money.ts';
import { rowsOf } from './happened.ts';

const partial = <T>(fields: Partial<T>) => fields as T;
const line = (id: string, what: Line['what'], at: number, words: string, market?: string): Line =>
  partial<Line>({
    id,
    what,
    at,
    words,
    ...(market ? { market } : {}),
  });

describe('rowsOf funding grouping and trade-close deduplication', () => {
  it('groups daily funding, drops funding within 60s of a same-market closed trade, and keeps other markets', () => {
    const day = Date.UTC(2026, 11, 20, 12, 0, 0);
    const lines: Line[] = [
      line('t1', 'trade', day, 'BTC long closed', 'BTC-PERP'),
      line('f-near', 'funding', day - 30_000, 'Funding', 'BTC-PERP'),
      line('f-other', 'funding', day - 30_000, 'Funding', 'ETH-PERP'),
      line('f-far', 'funding', day - 3_600_000, 'Funding', 'BTC-PERP'),
    ];
    const rows = rowsOf(lines, 'day', false);
    expect(rows.map((r) => r.of.map((x) => x.id))).toEqual([['t1'], ['f-other', 'f-far']]);
  });

  it('keeps funding in hour and each modes even next to closed trades', () => {
    const day = Date.UTC(2026, 11, 20, 12, 0, 0);
    const lines: Line[] = [
      line('t1', 'trade', day, 'BTC long closed', 'BTC-PERP'),
      line('f-near', 'funding', day - 10_000, 'Funding', 'BTC-PERP'),
    ];
    expect(rowsOf(lines, 'hour', false).map((r) => r.of.map((x) => x.id))).toEqual([['t1'], ['f-near']]);
    expect(rowsOf(lines, 'each', false).map((r) => r.of.map((x) => x.id))).toEqual([['t1'], ['f-near']]);
  });
});
