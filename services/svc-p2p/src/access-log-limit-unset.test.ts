import { describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('instruments.accessLog limit unset refuse', () => {



  it('accessLogFor reads the log by the limit it was given, capped at 500', async () => {
    const { sql, calls } = recordingSql();
    const instruments = new InstrumentService(sql);
    await expect(instruments.accessLogFor('owner')).rejects.toMatchObject({ code: 'p2p.access_log_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(instruments.accessLogFor('owner', 100)).resolves.toEqual([]);
    await instruments.accessLogFor('owner', 501);
    expect(limitsOf(calls)).toEqual([100, 500]);
  });
});
