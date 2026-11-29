/**
 * The recurring buy's top-up on real PostgreSQL (J-copy-bots-otc-19 #6): the row and the raise of the most to invest are
 * written together, once per key; a top-up whose starting maximum moved writes neither. Rows are TEST.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlRecurringStore, type RecurringRule } from './store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');
  const url = new URL(raw);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  return url.toString();
}

const A = (v: string) => parseAmount(v);
const RULE = '7b1e4c2a-9d3f-5a6b-8c7d-1e2f3a4b5c6d';
const AT = new Date('2026-11-29T06:00:00Z');

const rule = (): RecurringRule => ({
  ruleId: RULE,
  userId: '11111111-1111-4111-8111-111111111111',
  clientRequestId: 'recurring-req-1',
  requestHash: 'h',
  venueId: 'test-venue',
  owner: '0x1111111111111111111111111111111111111111',
  agentAddress: '0x2222222222222222222222222222222222222222',
  region: 'DE',
  quoteAsset: 'USDC',
  basket: [{ symbol: 'BTC-USDC', baseAsset: 'BTC', weightPct: A('100'), lowestPrice: null, highestPrice: null }],
  amount: A('10'),
  frequency: 'daily',
  maxInvestment: A('30'),
  status: 'active',
  statusReason: null,
  nextRunAt: null,
  createdAt: AT,
  updatedAt: AT,
});

describe('SqlRecurringStore top-ups (shared test postgres)', () => {
  let db: TestDatabase;
  let store: SqlRecurringStore;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: testDatabaseUrl(), migrations });
    store = new SqlRecurringStore(db.sql);
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.recurring_buy_topups, trade.recurring_buy_orders, trade.recurring_buy_slots, trade.recurring_buy_rules`;
    await store.insertOnce(rule());
  });

  it('writes a top-up and its raise once per key', async () => {
    const t = { ruleId: RULE, clientId: 'topup-1', amount: A('20'), maxBefore: A('30'), maxAfter: A('50'), at: AT };
    expect(await store.topUp(t)).toEqual({ topUp: t, created: true });
    expect((await store.find(RULE))?.maxInvestment).toBe(A('50'));
    // The same key again answers the stored row and raises nothing more, even read against the new maximum.
    expect(await store.topUp({ ...t, maxBefore: A('50'), maxAfter: A('70') })).toEqual({ topUp: t, created: false });
    expect((await store.find(RULE))?.maxInvestment).toBe(A('50'));
    expect(await store.findTopUp(RULE, 'topup-1')).toEqual(t);
  });

  it('writes neither the row nor the raise when the maximum moved first', async () => {
    const stale = { ruleId: RULE, clientId: 'topup-2', amount: A('5'), maxBefore: A('25'), maxAfter: A('30'), at: AT };
    expect(await store.topUp(stale)).toBeNull();
    expect(await store.findTopUp(RULE, 'topup-2')).toBeNull();
    expect((await store.find(RULE))?.maxInvestment).toBe(A('30'));
  });

  it('refuses a row whose raise is not its amount', async () => {
    await expect(
      store.topUp({ ruleId: RULE, clientId: 'topup-3', amount: A('5'), maxBefore: A('30'), maxAfter: A('40'), at: AT }),
    ).rejects.toThrow(/recurring_buy_topups_after_ck/);
    expect((await store.find(RULE))?.maxInvestment).toBe(A('30'));
  });
});
