import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlAllowanceStore, type AllowanceRecord } from './own-agent-allowance-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The allowance store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c1';
const AGENT = '22222222-2222-4222-8222-2222222222c2';
let n = 0;
const id = () => {
  n += 1;
  return `a1a1a1a1-0000-4000-8000-${String(n).padStart(12, '0')}`;
};
const allowance = (allowanceId: string, agentId = AGENT): AllowanceRecord => ({
  userId: USER,
  allowanceId,
  agentId,
  venueId: 'test-venue-sim',
  owner: '0x00000000000000000000000000000000000000c1',
  subAccount: '0x00000000000000000000000000000000000000c2',
  asset: 'USDC',
  amount: a('20'),
  period: 'week',
  agentAddress: `0x${allowanceId.replace(/-/g, '').padStart(40, '0').slice(-40)}`,
  status: 'signing',
  createdAt: new Date(Date.now() - 1_000),
  endsAt: new Date(Date.now() + 7 * 86_400_000),
  activeAt: null,
  revokedAt: null,
});

describe('SqlAllowanceStore on Postgres (trade.user_venue_own_agent_allowances, trade.user_venue_own_agent_draws)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it("J-wallet-13: listLive answers the person's signing and active allowances of every agent, oldest first, and no one else's", async () => {
    const store = new SqlAllowanceStore(db!.sql);
    const who = '11111111-1111-4111-8111-1111111111c9';
    const other = '11111111-1111-4111-8111-1111111111c8';
    const mk = (userId: string, agentId: string, ageMs: number): AllowanceRecord => ({
      ...allowance(id(), agentId),
      userId,
      createdAt: new Date(Date.now() - ageMs),
    });
    const older = mk(who, '22222222-2222-4222-8222-2222222222d1', 5_000);
    const newer = mk(who, '22222222-2222-4222-8222-2222222222d2', 2_000);
    const gone = mk(who, '22222222-2222-4222-8222-2222222222d3', 9_000);
    const theirs = mk(other, '22222222-2222-4222-8222-2222222222d4', 1_000);
    for (const r of [older, newer, gone, theirs]) expect('stored' in (await store.insertOnce(r))).toBe(true);
    await store.activate(who, older.allowanceId, new Date());
    await store.abandon(who, gone.allowanceId);
    expect((await store.listLive(who)).map((r) => [r.allowanceId, r.status])).toEqual([
      [older.allowanceId, 'active'],
      [newer.allowanceId, 'signing'],
    ]);
    await store.revoke(who, older.allowanceId, new Date());
    expect((await store.listLive(who)).map((r) => r.allowanceId)).toEqual([newer.allowanceId]);
    expect((await store.listLive(other)).map((r) => r.allowanceId)).toEqual([theirs.allowanceId]);
  });
});
