import { describe, expect, it } from 'vitest';
import { P2pService } from './p2p-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('ops.lateSettlements limit unset refuse', () => {


  it('listLateSettlements refuses an omitted limit before any query, and reads by the limit it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, {} as never);
    await expect(p2p.listLateSettlements()).rejects.toMatchObject({ code: 'p2p.late_settlements_list_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.listLateSettlements(100)).resolves.toEqual([]);
    expect(limitsOf(calls)).toEqual([100]);
    await p2p.listLateSettlements(201);
    expect(limitsOf(calls)).toEqual([100, 200]);
  });
});
