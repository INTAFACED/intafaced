import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { formatAmount, MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlCopyFollowStore } from './follow-store.js';
import { truncateTradeExceptOrderEvents } from '../spot/__tests__/saga-trade-fixture.js';
import { CopyService } from '../controls/test-admission.js';
import { copyCloseClientOrderId, type CopyClosePlaceInput, type CopyClosePort } from './copy-close.js';
import { orderIdFor } from '../spot/ids.js';
import { SqlMirrorEventLog } from './mirror-events.js';
import { recordCopySkip } from './skip-log.js';
import type { LeaderFill } from './copy-service.js';
import type { StepUpCheck } from '@intafaced/contracts';

const approveStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'appr-test', consumedAt: null, replayed: false }) };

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

  async function fillOrder(orderId: string, qty: string) {
    seq += 1;
    await db!.sql`UPDATE trade.orders SET filled_qty = ${qty}, status = 'filled' WHERE id = ${orderId}`;
    await db!.sql`
      INSERT INTO trade.fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
      ) VALUES (${randomUUID()}, ${orderId}, ${randomUUID()}, ${BTC_ID}, ${FOLLOWER}, 'sell', 'taker', '99', ${qty}, '99', 'USDT', '0', 0, ${seq})
    `;
  }

  // Stands in for the venue's close: it records the close and its order, the way the service reads them back.
  function closePort(calls: CopyClosePlaceInput[]): CopyClosePort {
    return {
      async latest(followId, closeKey) {
        const rows = await db!.sql<Array<Record<string, string>>>`
          SELECT c.*, c.qty::text AS qty, c.price::text AS price, o.status::text AS order_status
            FROM trade.copy_close_orders c JOIN trade.orders o ON o.id = c.follower_order_id::uuid
           WHERE c.follow_id = ${followId} AND (c.close_key = ${closeKey} OR starts_with(c.close_key, ${closeKey + '#'}))
           ORDER BY c.close_key DESC
        `;
        const row = rows[0];
        if (!row) return null;
        const record = {
          closeKey: row.close_key!,
          followId,
          leaderFillId: row.leader_fill_id!,
          followerOrderId: row.follower_order_id!,
          clientOrderId: row.client_order_id!,
          symbol: 'BTC-USDT',
          marketId: BTC_ID,
          qty: parseAmount(row.qty!),
          price: parseAmount(row.price!),
        };
        return { record, attempts: rows.length, settled: row.order_status === 'filled' || row.order_status === 'cancelled' };
      },
      resume: async (_who, record) => ({ orderId: record.followerOrderId }),
      async place(who, input) {
        calls.push(input);
        const clientOrderId = copyCloseClientOrderId(input.closeKey);
        const orderId = orderIdFor(who.userId, BTC_ID, clientOrderId);
        await db!.sql`
          INSERT INTO trade.copy_close_orders (close_key, follow_id, leader_fill_id, follower_order_id, client_order_id, qty, price)
          VALUES (${input.closeKey}, ${input.followId}, ${input.leaderFillId}, ${orderId}, ${clientOrderId}, ${formatAmount(input.qty)}, '99')
        `;
        await db!.sql`
          INSERT INTO trade.orders (
            id, user_id, market_id, client_order_id, side, type, price, qty, status, tif, hold_asset, hold_amount, fee_discount_bps
          ) VALUES (
            ${orderId}, ${who.userId}, ${BTC_ID}, ${clientOrderId}, 'sell', 'limit', '99',
            ${formatAmount(input.qty)}::numeric, 'open', 'GTC', 'BTC', ${formatAmount(input.qty)}::numeric, 0
          )
        `;
        return { orderId };
      },
    };
  }

  function harness(opts: { leaderFills?: LeaderFill[] } = {}) {
    const ledger = new MemoryLedger();
    const calls: CopyClosePlaceInput[] = [];
    const mirrored: string[] = [];
    const copy = new CopyService(ledger, {
      stepUp: approveStepUp,
      feeShareLaw: { published: true, leaderShareBps: 5_000, earningsCapPerFollower: '100', decayRoundTrips: 100, decayShareBps: 1_000 },
      jurisdictionLaw: { published: true, allowedRegions: ['SG'] },
      placeMirrorEnabled: true,
      store: new SqlCopyFollowStore(db!.sql),
      sql: db!.sql,
      placeFollowerOrder: async (_who, input) => {
        mirrored.push(input.clientOrderId);
        return { orderId: randomUUID() };
      },
      lookupLeaderFill: async (fillId) => opts.leaderFills?.find((f) => f.fillId === fillId) ?? null,
      copyClose: closePort(calls),
    });
    return { copy, calls, mirrored, ledger };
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

  it('closes a position once; the same close again returns the same order', async () => {
    const box = harness();
    const followId = await follow(box.copy);
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });

    const first = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    const key = `copy.close:${followId}:${bought.leaderFillId}`;
    expect(first).toMatchObject({ qty: '0.5', duplicate: false, orderId: orderIdFor(FOLLOWER, BTC_ID, copyCloseClientOrderId(key)) });
    expect(box.calls.map((c) => [c.closeKey, formatAmount(c.qty)])).toEqual([[key, '0.5']]);
    expect((await box.copy.copiedPositions(principal, { followId })).positions[0]).toMatchObject({ open: '0', status: 'closing' });

    const again = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    expect(again).toMatchObject({ orderId: first.orderId, duplicate: true });
    expect(box.calls).toHaveLength(1);

    await fillOrder(first.orderId, '0.5');
    expect((await box.copy.copiedPositions(principal, { followId })).positions[0]).toMatchObject({ open: '0', status: 'closed' });
  });

  it('refuses more than is open by its typed code; nothing is recorded or placed and the position reads the same', async () => {
    const box = harness();
    const followId = await follow(box.copy);
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    const before = await box.copy.copiedPositions(principal, { followId });

    await expect(box.copy.closePosition(principal, { followId, positionId: bought.orderId, qty: '1' })).rejects.toMatchObject({
      code: 'trade.copy_close_qty_exceeds',
    });
    expect(box.calls).toEqual([]);
    expect(await db!.sql`SELECT 1 FROM trade.copy_close_orders`).toHaveLength(0);
    expect(await box.copy.copiedPositions(principal, { followId })).toEqual(before);
  });

  it('after the close is cancelled unfilled, closing again places the next attempt, once', async () => {
    const box = harness();
    const followId = await follow(box.copy);
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    const key = `copy.close:${followId}:${bought.leaderFillId}`;

    const first = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    await db!.sql`UPDATE trade.orders SET status = 'cancelled' WHERE id = ${first.orderId}`;
    expect((await box.copy.copiedPositions(principal, { followId })).positions[0]).toMatchObject({ open: '0.5', status: 'open' });

    const second = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    expect(second).toMatchObject({ duplicate: false, qty: '0.5' });
    expect(second.orderId).not.toBe(first.orderId);
    expect(box.calls.map((c) => c.closeKey)).toEqual([key, `${key}#2`]);

    const again = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    expect(again).toMatchObject({ orderId: second.orderId, duplicate: true });
    expect(box.calls).toHaveLength(2);
  });

  const leaderSell = (fillId: string): LeaderFill => ({
    fillId,
    userId: LEADER,
    marketId: 'BTC-USDT',
    side: 'sell',
    qty: parseAmount('0.5'),
    notional: parseAmount('50'),
  });
  const planSell = (copy: CopyService, followId: string, fillId: string) =>
    copy.planMirrorForFollow(principal, { followId, fillId, marketId: 'BTC-USDT', side: 'sell', qty: '0.5', notional: '50' });

  it("after Close on an active follow, no leader sell moves the follower's own holdings", async () => {
    const box = harness({ leaderFills: [leaderSell('lead-sell-after-close')] });
    const followId = await follow(box.copy);
    await box.copy.grantSessionKey(principal, { followId });
    await box.ledger.post(
      recipes.deposit({ userId: FOLLOWER, assetId: 'BTC', amount: parseAmount('2'), rail: 'test', railRef: 'btc-own' }),
    );
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    const closed = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    await fillOrder(closed.orderId, '0.5');
    const holdings = await box.ledger.balances('user', FOLLOWER);
    const sells = await db!.sql`SELECT id FROM trade.orders WHERE side = 'sell' ORDER BY id`;

    await expect(planSell(box.copy, followId, 'lead-sell-after-close')).rejects.toMatchObject({ code: 'trade.copy_position_closed' });
    expect(box.calls).toHaveLength(1);
    expect(box.mirrored).toEqual([]);
    expect(await db!.sql`SELECT id FROM trade.orders WHERE side = 'sell' ORDER BY id`).toEqual(sells);
    expect(await box.ledger.balances('user', FOLLOWER)).toEqual(holdings);
    expect(
      holdings.filter((b) => b.account.assetId === 'BTC' && b.account.kind === 'available').map((b) => formatAmount(b.amount)),
    ).toEqual(['2']);
  });

  it('a leader sell planned while the copy was open is refused at place once the follower closed it: nothing is sold', async () => {
    const box = harness({ leaderFills: [leaderSell('lead-sell-planned')] });
    const followId = await follow(box.copy);
    await box.copy.grantSessionKey(principal, { followId });
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    expect(await planSell(box.copy, followId, 'lead-sell-planned')).toMatchObject({ side: 'sell', qty: '0.5' });

    const closed = await box.copy.closePosition(principal, { followId, positionId: bought.orderId });
    await fillOrder(closed.orderId, '0.5');
    await expect(
      box.copy.placeMirrorForFollow(principal, { followId, fillId: 'lead-sell-planned', leaderPaper: false }),
    ).rejects.toMatchObject({
      code: 'trade.copy_position_closed',
    });
    expect(box.calls).toHaveLength(1);
    expect(box.mirrored).toEqual([]);
    expect(
      await db!.sql`SELECT 1 FROM trade.copy_placed_mirrors WHERE follow_id = ${followId} AND fill_id = 'lead-sell-planned'`,
    ).toHaveLength(0);
  });

  it('after a part is closed, a leader sell on an active follow is capped at what the copy still holds open', async () => {
    const box = harness({ leaderFills: [leaderSell('lead-sell-part')] });
    const followId = await follow(box.copy);
    const bought = await filledOrder({ followId, side: 'buy', qty: '0.5', at: '2026-10-24T08:00:01Z' });
    const closed = await box.copy.closePosition(principal, { followId, positionId: bought.orderId, qty: '0.2' });
    await fillOrder(closed.orderId, '0.2');

    expect(await planSell(box.copy, followId, 'lead-sell-part')).toMatchObject({ side: 'sell', qty: '0.3' });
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
