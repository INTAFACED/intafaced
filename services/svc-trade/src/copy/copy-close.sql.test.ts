import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlCopyFollowStore } from './follow-store.js';
import { truncateTradeExceptOrderEvents } from '../spot/__tests__/saga-trade-fixture.js';
import { CopyService } from '../controls/test-admission.js';
import { SqlMirrorEventLog } from './mirror-events.js';
import { recordCopySkip } from './skip-log.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const FOLLOWER = '11111111-1111-4111-8111-1111111111d1';
const LEADER = '22222222-2222-4222-8222-2222222222d2';
const SESSION = '33333333-3333-4333-8333-3333333333d3';
const BTC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad1';

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. Copy close does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const principal = {
  sub: FOLLOWER,
  userId: FOLLOWER,
  sid: SESSION,
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date('2099-01-01T00:00:00Z'),
} as Principal;

describe('copy.closePosition on Postgres (CB-copy-10)', () => {
  let db: TestDatabase | undefined;
  let seq = 0;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  beforeEach(async () => {
    await truncateTradeExceptOrderEvents(db!.sql);
    await db!.sql`DELETE FROM trade.copy_close_orders`;
    seq = 0;
    await db!.sql`
      INSERT INTO trade.markets (
        id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at
      ) VALUES (${BTC_ID}, 'BTC-USDT', 'BTC', 'USDT', 'spot', '0.01', '0.0001', '0.0001', '1', 10, 20, 'active', 'BTC-USDT', now())
    `;
  });

  async function filledOrder(input: { followId?: string; side: 'buy' | 'sell'; qty: string; at: string; clientOrderId?: string }) {
    const orderId = randomUUID();
    const leaderFillId = `leader-${randomUUID()}`;
    seq += 1;
    await db!.sql`
      INSERT INTO trade.orders (
        id, user_id, market_id, client_order_id, side, type, price, qty, filled_qty, status, tif,
        hold_asset, hold_amount, fee_discount_bps
      ) VALUES (
        ${orderId}, ${FOLLOWER}, ${BTC_ID}, ${input.clientOrderId ?? null}, ${input.side}, 'limit',
        '100', ${input.qty}, ${input.qty}, 'filled', 'GTC', 'BTC', ${input.qty}, 0
      )
    `;
    await db!.sql`
      INSERT INTO trade.fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
      ) VALUES (
        ${randomUUID()}, ${orderId}, ${randomUUID()}, ${BTC_ID}, ${FOLLOWER}, ${input.side}, 'taker',
        '100', ${input.qty}, '100', 'USDT', '0', 0, ${seq}
      )
    `;
    if (input.followId) {
      await db!.sql`
        INSERT INTO trade.copy_placed_mirrors (follow_id, fill_id, order_id, client_order_id, price, created_at)
        VALUES (${input.followId}, ${leaderFillId}, ${orderId}, ${`mirror-${leaderFillId}`}, '100', ${input.at}::timestamptz)
      `;
    }
    return { orderId, leaderFillId };
  }

  function harness() {
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: { published: true, leaderShareBps: 5_000, earningsCapPerFollower: '100', decayRoundTrips: 100, decayShareBps: 1_000 },
      jurisdictionLaw: { published: true, allowedRegions: ['SG'] },
      placeMirrorEnabled: true,
      store: new SqlCopyFollowStore(db!.sql),
      sql: db!.sql,
    });
    return { copy };
  }

  async function follow(copy: CopyService) {
    const made = await copy.follow(principal, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100000',
      maxAggregateExposure: '100000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    return made.followId;
  }

  it('reads each copied buy with what is open, newest first, after the leader sells copied', async () => {
    const box = harness();
    const followId = await follow(box.copy);
    await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    const second = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:02Z' });
    await filledOrder({ followId, side: 'sell', qty: '0.7', at: '2026-10-24T08:00:03Z' });

    const { positions } = await box.copy.copiedPositions(principal, { followId });
    expect(positions.map((p) => [p.positionId, p.open, p.status])).toEqual([
      [second.orderId, '0.3', 'open'],
      [expect.any(String), '0', 'closed'],
    ]);
  });

  it('keeps one skip row per follow and leader fill on Postgres, newest first', async () => {
    const log = new SqlMirrorEventLog(db!.sql);
    const followId = `follow-${randomUUID()}`;
    const at = new Date('2026-10-24T08:00:00.000Z');
    expect(await recordCopySkip(log, { followId, leaderFillId: 'fill-a', reason: 'paused', at })).toBe('inserted');
    expect(await recordCopySkip(log, { followId, leaderFillId: 'fill-a', reason: 'stopped', at })).toBe('replay');
    await recordCopySkip(log, { followId, leaderFillId: 'fill-b', reason: 'risk_control', at: new Date(at.getTime() + 1000) });
    expect((await log.listSkips(followId, 100)).map((r) => [r.leaderFillId, r.code])).toEqual([
      ['fill-b', 'risk_control'],
      ['fill-a', 'paused'],
    ]);
  });
});
