import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { type UserVenueAccount } from '@intafaced/venue-contracts';
import { BUILDER_FEE_READ_OVERLAP_MS, SqlBuilderFeeStore } from './builder-fee-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The builder-fee store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111111b1';
const OWNER = '0x00000000000000000000000000000000000000a1';

describe('SqlBuilderFeeStore on Postgres (trade.venue_builder_fees)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const account: UserVenueAccount = { venueId: 'test-venue-sim', owner: OWNER, subAccount: null };
  const fee = (fillId: string, at: string, status: 'posted' | 'refused' | 'not_our_order', acct = account) => ({
    venueId: 'test-venue-sim',
    fillId,
    userId: USER,
    account: acct,
    assetId: 'USDC',
    amount: parseAmount('0.000123456789012345'),
    filledAt: new Date(at),
    status,
    refusalCode: status === 'refused' ? 'ledger.asset_unknown' : null,
    ledgerTxId: status === 'posted' ? `tx-${fillId}` : null,
  });

  it('keeps a posted fill posted, replaces a refused one, and lists a period exactly, amounts to the last digit', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'refused'), new Date());
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'posted'), new Date());
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'refused'), new Date());
    const rows = await store.inPeriod('test-venue-sim', new Date('2026-11-09T11:00:00.000Z'), new Date('2026-11-09T12:00:00.000Z'));
    expect(rows).toEqual([fee('f2', '2026-11-09T11:00:00.000Z', 'posted')]);
    // The period's end is open: a fill at exactly `to` belongs to the next period.
    expect(await store.inPeriod('test-venue-sim', new Date('2026-11-09T10:00:00.000Z'), new Date('2026-11-09T11:00:00.000Z'))).toEqual([
      fee('f1', '2026-11-09T10:05:00.000Z', 'posted'),
    ]);
    // The table refuses a posted row with no ledger transaction.
    await expect(db!.sql`UPDATE trade.venue_builder_fees SET ledger_tx_id = NULL WHERE fill_id = 'f2'`).rejects.toThrow(
      /venue_builder_fees_outcome_ck/,
    );
  });

  it('records "not our order" with no ledger transaction, replaced by a later outcome, never over a posted one (1b)', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    const at = '2026-11-09T15:00:00.000Z';
    const period = [new Date(at), new Date('2026-11-09T16:00:00.000Z')] as const;
    await store.record(fee('n1', at, 'not_our_order'), new Date());
    expect(await store.inPeriod('test-venue-sim', ...period)).toEqual([fee('n1', at, 'not_our_order')]);
    await store.record(fee('n1', at, 'posted'), new Date());
    await store.record(fee('n1', at, 'not_our_order'), new Date());
    expect(await store.inPeriod('test-venue-sim', ...period)).toEqual([fee('n1', at, 'posted')]);
    await expect(
      db!.sql`UPDATE trade.venue_builder_fees SET status = 'not_our_order', refusal_code = NULL WHERE fill_id = 'n1'`,
    ).rejects.toThrow(/venue_builder_fees_outcome_ck/);
  });

  it("reads one person's fees on one account since a time, oldest first, with each ledger transaction (J-derivatives-12 #4)", async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    const OTHER = '33333333-3333-4333-8333-3333333333c3';
    const mine = { ...account, owner: '0x00000000000000000000000000000000000000c1' };
    await store.record(fee('j12-a', '2026-11-12T10:00:00.000Z', 'posted', mine), new Date());
    await store.record(fee('j12-b', '2026-11-12T10:05:00.000Z', 'refused', mine), new Date());
    await store.record({ ...fee('j12-c', '2026-11-12T10:06:00.000Z', 'posted', mine), userId: OTHER }, new Date());
    await store.record(fee('j12-d', '2026-11-12T10:07:00.000Z', 'posted', { ...mine, subAccount: '0xsub' }), new Date());
    const rows = await store.ofUser(USER, mine, new Date('2026-11-12T09:59:00.000Z'));
    expect(rows.map((r) => [r.fillId, r.status, r.ledgerTxId, r.amount])).toEqual([
      ['j12-a', 'posted', 'tx-j12-a', parseAmount('0.000123456789012345')],
      ['j12-b', 'refused', null, parseAmount('0.000123456789012345')],
    ]);
    expect((await store.ofUser(USER, mine, new Date('2026-11-12T10:01:00.000Z'))).map((r) => r.fillId)).toEqual(['j12-b']);
  });

  it('reads on from the oldest refused fill when it is older than a minute before the latest, so it is tried again (#10046)', async () => {
    const sql = db!.sql;
    const store = new SqlBuilderFeeStore(sql);
    await store.record(fee('r10046', '2026-11-20T10:06:00.000Z', 'refused'), new Date());
    await store.record(fee('n10046', '2026-11-20T10:05:30.000Z', 'not_our_order'), new Date());
    await store.record(fee('f10046', '2026-11-20T10:10:00.000Z', 'posted'), new Date());
    expect((await store.accounts('test-venue-sim'))[0]?.since).toEqual(new Date('2026-11-20T10:06:00.000Z'));
    // Once posted, the read goes back to a minute before the latest fill.
    await store.record({ ...fee('r10046', '2026-11-20T10:06:00.000Z', 'posted') }, new Date());
    expect((await store.accounts('test-venue-sim'))[0]?.since).toEqual(
      new Date(Date.parse('2026-11-20T10:10:00.000Z') - BUILDER_FEE_READ_OVERLAP_MS),
    );
  });
});
