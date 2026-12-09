import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { NO_LIMITS, SqlAgentAccountStore, type AgentAccountRecord, type AgentMoveRecord } from './agent-account-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The agent account store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111111d1';
const ACCOUNT = '5a5a5a5a-0000-4000-8000-0000000000d1';
const a = parseAmount;
const account: AgentAccountRecord = {
  userId: USER,
  accountId: ACCOUNT,
  venueId: 'test-venue-sim',
  owner: '0x00000000000000000000000000000000000000d1',
  subAccount: null,
  name: 'assistant-0000000000d1',
  asset: 'USDC',
  cap: a('200'),
  limits: NO_LIMITS,
  agentAddress: '0x00000000000000000000000000000000000000a1',
  fundAmount: a('150'),
  status: 'opening',
  createdAt: new Date('2026-11-09T12:00:00Z'),
  openedAt: null,
  closedAt: null,
};
const move = (moveId: string, amount: string, direction: AgentMoveRecord['direction'] = 'into_sub_account'): AgentMoveRecord => ({
  userId: USER,
  accountId: ACCOUNT,
  moveId,
  direction,
  amount: a(amount),
  state: 'pending',
  createdAt: new Date(),
});

describe('SqlAgentAccountStore on Postgres (trade.user_venue_agent_accounts, trade.user_venue_agent_moves)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it("keeps the person's own caps (J-agents-21 #16): written under the row lock, read back as set, and a zero refused", async () => {
    const store = new SqlAgentAccountStore(db!.sql);
    const limits = { maxOrderNotional: a('50'), maxLeverage: 2, maxDailyLoss: a('25.5') };
    await store.lockedUpdate(USER, ACCOUNT, async () => ({ limits }));
    expect((await store.find(USER, ACCOUNT))?.limits).toEqual(limits);
    // Another field's update leaves them as they were.
    await store.update(USER, ACCOUNT, { cap: a('200') });
    expect((await store.find(USER, ACCOUNT))?.limits).toEqual(limits);
    await expect(
      db!.sql`UPDATE trade.user_venue_agent_accounts SET max_order_notional = '0' WHERE account_id = ${ACCOUNT}`,
    ).rejects.toThrow(/max_order_ck/);
    await expect(db!.sql`UPDATE trade.user_venue_agent_accounts SET max_leverage = 0 WHERE account_id = ${ACCOUNT}`).rejects.toThrow(
      /max_leverage_ck/,
    );
  });

  it('one open submitted many times at once stores one account and answers every call with it, never 23505 on the agent key (#8886)', async () => {
    const store = new SqlAgentAccountStore(db!.sql);
    // The same open carries the same (user_id, account_id) and the same agent_address, the address made from them.
    for (let round = 0; round < 40; round += 1) {
      const id = `5a5a5a5a-0000-4000-8000-${(0x100000000 + round).toString(16).padStart(12, '0')}`;
      const same: AgentAccountRecord = { ...account, accountId: id, agentAddress: `0x${(0xb100 + round).toString(16).padStart(40, '0')}` };
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => store.insertOnce(same, { ...move(id, '150'), accountId: id })),
      );
      expect(results.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
      for (const r of results) expect((r as PromiseFulfilledResult<AgentAccountRecord>).value).toEqual(same);
      expect((await store.moves(USER, id)).length).toBe(1);
    }
  });
});
