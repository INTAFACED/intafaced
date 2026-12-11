import { describe, expect, it } from 'vitest';
import { P2pService } from './p2p-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

const USER = '11111111-1111-4111-8111-111111111111';

describe('trades.list limit unset refuse', () => {


  it('listTrades refuses an omitted limit before any query, and reads by the limit it was given', async () => {
    const { sql, calls } = recordingSql();
    const p2p = new P2pService(sql, {} as never, {} as never, {} as never);
    await expect(p2p.listTrades(USER)).rejects.toMatchObject({ code: 'p2p.trade_list_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(p2p.listTrades(USER, 50)).resolves.toEqual([]);
    expect(limitsOf(calls)).toEqual([50]);
    await p2p.listTrades(USER, 201);
    expect(limitsOf(calls)).toEqual([50, 200]);
  });
});
