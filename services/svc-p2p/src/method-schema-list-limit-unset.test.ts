import { describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('instruments.methods.list limit unset refuse', () => {



  it('listMethodSchemas reads the registry by the limit it was given, capped at 200', async () => {
    const { sql, calls } = recordingSql();
    const instruments = new InstrumentService(sql);
    await expect(instruments.listMethodSchemas({ includeDisabled: true })).rejects.toMatchObject({
      code: 'p2p.method_schema_list_limit_unset',
    });
    expect(calls).toHaveLength(0);
    await expect(instruments.listMethodSchemas({ includeDisabled: true, limit: 50 })).resolves.toEqual([]);
    await instruments.listMethodSchemas({ includeDisabled: true, country: 'DE', limit: 7 });
    await instruments.listMethodSchemas({ includeDisabled: true, limit: 201 });
    expect(limitsOf(calls)).toEqual([50, 7, 200]);
  });
});
