import { describe, expect, it } from 'vitest';
import { MerchantService } from './merchant-service.js';
import { limitsOf, recordingSql } from './testing/sql-recorder-fixture.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('merchants.history limit unset refuse', () => {



  it('history reads the event log by the limit it was given, capped at 200', async () => {
    const { sql, calls } = recordingSql();
    const merchants = new MerchantService(sql, {} as never);
    await expect(merchants.history(USER)).rejects.toMatchObject({ code: 'p2p.merchant_history_limit_unset' });
    expect(calls).toHaveLength(0);
    await expect(merchants.history(USER, 50)).resolves.toEqual([]);
    await merchants.history(USER, 201);
    expect(limitsOf(calls)).toEqual([50, 200]);
  });
});
