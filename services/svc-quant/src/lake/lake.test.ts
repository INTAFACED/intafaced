import { describe, expect, it } from 'vitest';
import { coverageOf, type LakePass } from './lake.js';

// RC-algo-dev-02 (J-algo-dev-16 #2): capture from the exchange's public routes, coverage and gaps from the passes.
const pass = (at: string, ok = true): LakePass => ({ symbol: 'BTC/USDT', kind: 'tick', at, ok, reason: ok ? null : 'down' });

describe('coverageOf', () => {
  it('a failed pass between two on-schedule ok passes is a hole, never unbroken coverage (#10374)', () => {
    const passes = [pass('2026-11-15T00:00:00.000Z'), pass('2026-11-15T00:00:05.000Z', false), pass('2026-11-15T00:00:10.000Z')];
    expect(coverageOf(passes, 5)).toEqual({
      ranges: [
        { from: '2026-11-15T00:00:00.000Z', to: '2026-11-15T00:00:00.000Z' },
        { from: '2026-11-15T00:00:10.000Z', to: '2026-11-15T00:00:10.000Z' },
      ],
      holes: [{ from: '2026-11-15T00:00:00.000Z', to: '2026-11-15T00:00:10.000Z' }],
    });
  });
});
