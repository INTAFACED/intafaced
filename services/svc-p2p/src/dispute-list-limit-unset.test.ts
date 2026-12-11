import { describe, expect, it } from 'vitest';
import { P2pService } from './p2p-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

const MODERATOR = '44444444-4444-4444-8444-444444444444';

describe('disputes.list limit unset refuse', () => {


  it('listDisputes refuses an omitted limit before any query, and pages by the limit it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, {} as never);
    await expect(p2p.listDisputes({ moderatorId: MODERATOR })).rejects.toMatchObject({ code: 'p2p.dispute_list_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 })).resolves.toMatchObject({ disputes: [] });
    expect(limitsOf(calls)).toEqual([50]);
    await p2p.listDisputes({ moderatorId: MODERATOR, limit: 201 });
    expect(limitsOf(calls)).toEqual([50, 200]);
  });
});
