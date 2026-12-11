import { describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('purgeExpiredSnapshots limit unset refuse', () => {



  it('purgeExpiredSnapshots purges by the batch it was given, capped at 5000, and touches nothing without one', async () => {
    const { sql, calls } = recordingSql();
    const instruments = new InstrumentService(sql, { retentionDays: 90 });
    await expect(instruments.purgeExpiredSnapshots()).rejects.toMatchObject({ code: 'p2p.purge_snapshots_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(instruments.purgeExpiredSnapshots(500)).resolves.toEqual({ purged: 0 });
    await instruments.purgeExpiredSnapshots(5_001);
    expect(limitsOf(calls)).toEqual([500, 5_000]);
  });
});
