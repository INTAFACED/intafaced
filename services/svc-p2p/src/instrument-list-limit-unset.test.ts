import { describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('instruments.list limit unset refuse', () => {



  it('listInstruments reads by the limit it was given, capped at 200, and asks nothing without one', async () => {
    const { sql, calls } = recordingSql();
    const instruments = new InstrumentService(sql);
    await expect(instruments.listInstruments('owner', true)).rejects.toMatchObject({ code: 'p2p.instrument_list_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(instruments.listInstruments('owner', false, 50)).resolves.toEqual([]);
    await instruments.listInstruments('owner', false, 7);
    await instruments.listInstruments('owner', false, 201);
    expect(limitsOf(calls)).toEqual([50, 7, 200]);
  });
});
