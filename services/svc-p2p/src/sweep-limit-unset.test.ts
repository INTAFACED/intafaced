import { describe, expect, it } from 'vitest';
import { P2pService } from './p2p-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('sweep batch limit unset refuse', () => {



  it('sweepSettlements refuses an omitted batch before any query, and sweeps by the batch it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, {} as never);
    await expect(p2p.sweepSettlements()).rejects.toMatchObject({ code: 'p2p.sweep_settlements_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.sweepSettlements(100)).resolves.toMatchObject({ settled: 0, failed: 0 });
    await p2p.sweepSettlements(201);
    expect(limitsOf(calls)).toEqual([100, 200]);
  });

  it('sweepDeadlines refuses an omitted batch before any query, and sweeps by the batch it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, {} as never);
    const now = new Date('2026-11-28T00:00:00.000Z');
    await expect(p2p.sweepDeadlines(now)).rejects.toMatchObject({ code: 'p2p.sweep_deadlines_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.sweepDeadlines(now, 100)).resolves.toMatchObject({ failures: [] });
    await p2p.sweepDeadlines(now, 201);
    expect(limitsOf(calls)).toEqual([100, 200]);
  });
});
