import { describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { P2pService } from './p2p-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

describe('offers.list limit unset refuse', () => {


  it('listOffers refuses an omitted limit before any query, and reads the board by the limit it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, { instruments: new InstrumentService(sql) } as never);
    await expect(p2p.listOffers()).rejects.toMatchObject({ code: 'p2p.offer_list_limit_unset' });
    await expect(p2p.listOffers({ asset: 'USDT' })).rejects.toMatchObject({ code: 'p2p.offer_list_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.listOffers({ limit: 50 })).resolves.toEqual([]);
    expect(limitsOf(calls)).toEqual([50]);
    await p2p.listOffers({ limit: 201 });
    expect(limitsOf(calls)).toEqual([50, 200]);
  });
});
