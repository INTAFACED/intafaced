import { describe, expect, it } from 'vitest';
import { deepSince, readDeepWindow } from './history';

const M = 60_000;

describe('chart history', () => {
  it('asks once more from the new bucket when a boundary passed between picking since and the service reading it', async () => {
    const Q = 15 * M;
    const clock = [96 * Q - 1, 96 * Q + 5];
    const asked: number[] = [];
    const { result, since } = await readDeepWindow(
      '15m',
      () => clock.shift() ?? 96 * Q + 5,
      async (s) => {
        asked.push(s);
        return asked.length === 1 ? { ok: false, code: 'trade.candles_range_point_cap' } : { ok: true, data: [] };
      },
    );
    expect(asked).toEqual([deepSince('15m', 96 * Q - 1), deepSince('15m', 96 * Q)]);
    expect(asked[1]! - asked[0]!).toBe(Q);
    expect(result).toEqual({ ok: true, data: [] });
    expect(since).toBe(asked[1]);
  });

  it('keeps the refusal when the bucket did not change, and any other refusal, without asking again', async () => {
    let calls = 0;
    const cap = await readDeepWindow(
      '15m',
      () => 5 * M,
      async () => {
        calls += 1;
        return { ok: false, code: 'trade.candles_range_point_cap' };
      },
    );
    expect(cap.result).toEqual({ ok: false, code: 'trade.candles_range_point_cap' });
    const clock = [15 * M - 1, 15 * M + 1];
    const other = await readDeepWindow(
      '15m',
      () => clock.shift() ?? 15 * M + 1,
      async () => {
        calls += 1;
        return { ok: false, code: 'trade.market_unknown' };
      },
    );
    expect(other.result).toEqual({ ok: false, code: 'trade.market_unknown' });
    expect(calls).toBe(2);
  });



});
