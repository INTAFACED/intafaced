import { afterAll, beforeAll, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { opsDatabase } from '../testing/ops-database.js';
import { SqlReversalStore } from './store.js';

let database: Awaited<ReturnType<typeof opsDatabase>>;
let sql: Sql;
beforeAll(async () => {
  database = await opsDatabase();
  sql = postgres(database.url, { infer: true, max: 2, onnotice: () => undefined });
});
afterAll(async () => {
  await sql?.end({ timeout: 2 });
  await database?.drop();
});

// Catches: a process that remembers "nothing to reverse" and so leaves somebody's reversal waiting that another process has just started.
it('a reversal another process started is taken up at the next look, on Postgres', async () => {
  const store = new SqlReversalStore(sql);
  const at = new Date().toISOString();
  expect(await store.due(at, 10)).toEqual([]);
  const other = new SqlReversalStore(sql);
  const asked = await other.request({
    originalTxId: '11111111-1111-4111-8111-111111111111',
    reason: 'posted twice',
    caseRef: 'case-1',
    requestedBy: '22222222-2222-4222-8222-222222222222',
    at,
  });
  if (asked.kind !== 'created') throw new Error(`the reversal was ${asked.kind}`);
  await other.update(asked.row.requestNo, async () => ({
    patch: {
      state: 'posting',
      approvalId: 'approval-1',
      approverId: '33333333-3333-4333-8333-333333333333',
      approvedAt: at,
      lastAttemptAt: at,
      attempts: 1,
    },
    result: null,
  }));
  expect(await store.due(at, 10)).toEqual([asked.row.requestNo]);
});
