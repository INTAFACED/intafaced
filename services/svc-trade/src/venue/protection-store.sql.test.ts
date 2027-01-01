import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlEngineProtectionStore, type EngineProtection } from './protection-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

const a = parseAmount;
const row = (id: string, clientKey: string): EngineProtection => ({
  id,
  userId: '11111111-1111-4111-8111-1111111111c9',
  venueId: 'test-venue-sim',
  owner: '0x00000000000000000000000000000000000000c9',
  clientKey,
  symbol: 'TESTC-PERP',
  kind: 'stop_market',
  side: 'sell',
  quantity: a('1'),
  triggerSource: 'index',
  triggerPrice: a('95'),
  trailingDistance: null,
  bestPrice: null,
  agentAddress: '0x00000000000000000000000000000000000000a9',
  region: 'DE',
  status: 'firing',
  failure: null,
  cancelReason: null,
  firedAt: null,
  createdAt: new Date('2026-11-17T12:00:00Z'),
});

describe('SqlEngineProtectionStore on Postgres (trade.user_venue_engine_protections)', () => {
  let db: TestDatabase | undefined;
  let store: SqlEngineProtectionStore;
  beforeAll(async () => {
    db = await createTradeDatabase();
    store = new SqlEngineProtectionStore(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });

  // Catches: a stop that gave up and nobody hears of it, or one that is told again and again, or an ended stop that still changes.
  it('hands out what a stop left open until its person was told, and an ended stop changes in nothing else', async () => {
    const at = new Date('2026-12-01T00:00:00.000Z');
    const left = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a1', 'left'));
    const old = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a2', 'old'));
    expect(await store.move(left.id, 'firing', 'failed', at, { failure: 'TEST', unprotected: a('0.600000000000000001') })).toBe(true);
    expect(await store.move(old.id, 'firing', 'failed', at, { failure: 'TEST' })).toBe(true);
    expect((await store.untoldFailures()).map(({ id, unprotected }) => [id, unprotected])).toEqual([[left.id, a('0.600000000000000001')]]);
    await store.markTold(left.id, at);
    expect(await store.untoldFailures()).toEqual([]);
    const { sql } = db!;
    for (const [id, set] of [
      [left.id, sql`told_at = now()`],
      [left.id, sql`unprotected = 1`],
      [old.id, sql`told_at = now()`],
    ] as const)
      await expect(sql`UPDATE trade.user_venue_engine_protections SET ${set} WHERE id = ${id}`).rejects.toThrow(
        'only a live protection changes',
      );
  });
});
