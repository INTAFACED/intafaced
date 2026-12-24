import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { AuthError } from '@intafaced/auth';
import { principalFor, readyMarket } from '../spot/testing.js';
import { insertMarket } from '../spot/__tests__/saga-trade-fixture.js';
import { TradingControls } from '../controls/trading-controls.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { TradeOpsAdmin } from './service.js';
import { currentRiskForMarkets } from './risk.js';
import { tradeOpsAdminRouter } from './router.js';
import { bindTradingRestrictApprovals } from './trading-restrict.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

const rawUrl = process.env.TEST_DATABASE_URL?.trim();
if (!rawUrl) throw new Error('TEST_DATABASE_URL is unset; this suite does not start Docker');
const url = (() => {
  const parsed = new URL(rawUrl);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (name.endsWith('_test')) return rawUrl;
  parsed.pathname = '/intafaced_test';
  return parsed.toString();
})();

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const OP = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const operator = () => principalFor(OP, ['admin:read']);
const operatorWriter = () => principalFor(OP, ['admin:read', 'admin:write']);
const customer = () => principalFor(ALICE, ['trade:read']);
const BLANK_LIMITS = { collar: null, fatFinger: null, slippageCap: null, throttle: null, circuitBreaker: null };

describe('trade operator procedures', () => {
  let db: TestDatabase;
  let book: MemoryApprovalBook;
  let admin: TradeOpsAdmin;
  let marketId = '';

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  }, 60_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE
      trade.operator_audit,
      trade.operator_requests,
      trade.operator_risk_limits,
      trade.operator_export_jobs,
      trade.operator_reconcile_sweeps,
      trade.market_status_transitions,
      trade.account_restrictions,
      trade.account_control_history,
      trade.account_control_requests,
      trade.fills,
      trade.orders,
      trade.positions,
      trade.markets
      RESTART IDENTITY CASCADE`;
    const btc = readyMarket(randomUUID(), { symbol: 'BTC/USDT' });
    await insertMarket(db.sql, btc);
    marketId = btc.id;
    book = new MemoryApprovalBook();
    admin = new TradeOpsAdmin({ sql: db.sql, approvals: book });
  });

  afterEach(() => {
    delete process.env.IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL;
    bindTradingRestrictApprovals(null);
  });

  function allow(input: {
    approvalId: string;
    actionType: string;
    targetId: string;
    expectedVersion: string;
    body: unknown;
    operationId?: string;
  }): void {
    book.put({
      ...(input.operationId ? { operationId: input.operationId } : {}),
      approvalId: input.approvalId,
      actionType: input.actionType,
      targetService: 'svc-trade',
      targetId: input.targetId,
      expectedVersion: input.expectedVersion,
      payloadHash: payloadHash(input.body),
      requesterId: OP,
      approverId: APPROVER,
    });
  }

  it('refuses a stale or unapproved risk write and keeps every version', async () => {
    const reason = 'publish the fat-finger ceiling';
    await expect(
      admin.riskSet(operatorWriter(), {
        market: marketId,
        limits: { ...BLANK_LIMITS, fatFinger: '50' },
        expectedVersion: '0',
        reason,
        approvalId: 'none',
        operationId: 'op-none',
      }),
    ).rejects.toMatchObject({ code: 'approval_missing' });
    expect(await admin.riskHistory(operator(), marketId)).toEqual([]);
    const limits = { ...BLANK_LIMITS, fatFinger: '50' };
    allow({
      approvalId: 'risk-1',
      actionType: 'trade.risk_set',
      operationId: 'op-risk-1',
      targetId: marketId,
      expectedVersion: '0',
      body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion: '0', reason },
    });
    await expect(
      admin.riskSet(operatorWriter(), {
        market: marketId,
        limits,
        expectedVersion: '0',
        reason,
        approvalId: 'risk-1',
        operationId: 'risk-1',
      }),
    ).rejects.toMatchObject({ code: 'approval_mismatch' });
    const first = await admin.riskSet(operatorWriter(), {
      market: marketId,
      limits,
      expectedVersion: '0',
      reason,
      approvalId: 'risk-1',
      operationId: 'op-risk-1',
    });
    expect(first.version).toBe('1');
    expect(first.fatFinger).toBe('50');
    expect(first.collar).toBeNull();
    allow({
      approvalId: 'risk-stale',
      actionType: 'trade.risk_set',
      operationId: 'op-risk-stale',
      targetId: marketId,
      expectedVersion: '0',
      body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion: '0', reason },
    });
    await expect(
      admin.riskSet(operatorWriter(), {
        market: marketId,
        limits,
        expectedVersion: '0',
        reason,
        approvalId: 'risk-stale',
        operationId: 'op-risk-stale',
      }),
    ).rejects.toMatchObject({ code: 'risk_limit_stale' });
    const next = { ...BLANK_LIMITS, fatFinger: '80' };
    allow({
      approvalId: 'risk-2',
      actionType: 'trade.risk_set',
      operationId: 'op-risk-2',
      targetId: marketId,
      expectedVersion: '1',
      body: { actionType: 'trade.risk_set', market: marketId, limits: next, expectedVersion: '1', reason },
    });
    await admin.riskSet(operatorWriter(), {
      market: marketId,
      limits: next,
      expectedVersion: '1',
      reason,
      approvalId: 'risk-2',
      operationId: 'op-risk-2',
    });
    const history = await admin.riskHistory(operator(), marketId);
    expect(history.map((row) => row.version)).toEqual(['1', '2']);
    expect(history.every((row) => row.operatorId === OP && row.approverId === APPROVER)).toBe(true);
    expect(await admin.riskGet(operator(), marketId)).toMatchObject({ version: '2', fatFinger: '80', slippageCap: null });
  });

  it('writes the open-interest pair, keeps it on a write that leaves it out, and clears it on null (D-margin-05)', async () => {
    const reason = 'publish the open-interest limits';
    const write = async (limits: Record<string, string | null>, expectedVersion: string, approvalId: string) => {
      allow({
        approvalId,
        actionType: 'trade.risk_set',
        operationId: `op-${approvalId}`,
        targetId: marketId,
        expectedVersion,
        body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion, reason },
      });
      return admin.riskSet(operatorWriter(), {
        market: marketId,
        limits: limits as typeof BLANK_LIMITS,
        expectedVersion,
        reason,
        approvalId,
        operationId: `op-${approvalId}`,
      });
    };
    for (const bad of [
      { oiShareBps: '0' },
      { oiShareBps: '10001' },
      { oiShareBps: '12.5' },
      { oiLimit: '-1' },
      { oiLimit: `1${'0'.repeat(40)}` },
    ]) {
      await expect(write({ ...BLANK_LIMITS, oiLimit: '1000', oiShareBps: '1000', ...bad }, '0', 'oi-bad')).rejects.toMatchObject({
        code: 'risk_limit_not_exact',
      });
    }
    const first = await write({ ...BLANK_LIMITS, oiLimit: '1000', oiShareBps: '1000' }, '0', 'oi-1');
    expect(first).toMatchObject({ version: '1', oiLimit: '1000', oiShareBps: '1000' });

    const older = await write({ ...BLANK_LIMITS, fatFinger: '50' }, '1', 'oi-2');
    expect(older).toMatchObject({ version: '2', fatFinger: '50', oiLimit: '1000', oiShareBps: '1000' });

    const cleared = await write({ ...BLANK_LIMITS, fatFinger: '50', oiLimit: null, oiShareBps: '1000' }, '2', 'oi-3');
    expect(cleared).toMatchObject({ version: '3', oiLimit: null, oiShareBps: '1000' });
    expect(await admin.riskGet(operator(), marketId)).toMatchObject({ version: '3', oiLimit: null, oiShareBps: '1000' });
  });

  it('writes the dynamic price range, keeps it on a write that leaves it out, and clears it on null (D-instruments-08)', async () => {
    const reason = 'publish the dynamic price range';
    const write = async (limits: Record<string, string | null>, expectedVersion: string, approvalId: string) => {
      allow({
        approvalId,
        actionType: 'trade.risk_set',
        operationId: `op-${approvalId}`,
        targetId: marketId,
        expectedVersion,
        body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion, reason },
      });
      return admin.riskSet(operatorWriter(), {
        market: marketId,
        limits: limits as typeof BLANK_LIMITS,
        expectedVersion,
        reason,
        approvalId,
        operationId: `op-${approvalId}`,
      });
    };
    const range = { priceRangeMax: '0.2', priceRangeTrigger: '0.001', priceRangeCadenceSeconds: '30' };
    for (const bad of [
      { priceRangeMax: '0' },
      { priceRangeMax: '1' },
      { priceRangeMax: '-0.1' },
      { priceRangeTrigger: '1' },
      { priceRangeTrigger: 'x' },
      { priceRangeCadenceSeconds: '0' },
      { priceRangeCadenceSeconds: '86401' },
      { priceRangeCadenceSeconds: '1.5' },
    ]) {
      await expect(write({ ...BLANK_LIMITS, ...range, ...bad }, '0', 'range-bad')).rejects.toMatchObject({ code: 'risk_limit_not_exact' });
    }
    const first = await write({ ...BLANK_LIMITS, ...range }, '0', 'range-1');
    expect(first).toMatchObject({ version: '1', ...range });
    expect(await write({ ...BLANK_LIMITS, fatFinger: '50' }, '1', 'range-2')).toMatchObject({ version: '2', ...range });
    await expect(write({ ...BLANK_LIMITS, priceRangeTrigger: null }, '2', 'range-3')).rejects.toMatchObject({
      code: 'risk_limit_not_exact',
    });
    const none = { priceRangeMax: null, priceRangeTrigger: null, priceRangeCadenceSeconds: null };
    const cleared = await write({ ...BLANK_LIMITS, ...none }, '2', 'range-4');
    expect(cleared).toMatchObject({ version: '3', ...none });
  });

  it('reads the latest version as the newest one past version 9, not by its text', async () => {
    const reason = 'many versions';
    for (let v = 0; v < 11; v += 1) {
      const limits = { ...BLANK_LIMITS, fatFinger: String(100 + v) };
      const expectedVersion = String(v);
      allow({
        approvalId: `risk-many-${v}`,
        actionType: 'trade.risk_set',
        operationId: `op-risk-many-${v}`,
        targetId: marketId,
        expectedVersion,
        body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion, reason },
      });
      await admin.riskSet(operatorWriter(), {
        market: marketId,
        limits,
        expectedVersion,
        reason,
        approvalId: `risk-many-${v}`,
        operationId: `op-risk-many-${v}`,
      });
    }
    expect(await admin.riskGet(operator(), marketId)).toMatchObject({ version: '11', fatFinger: '110' });
    expect((await currentRiskForMarkets(db.sql, [marketId])).get(marketId)).toMatchObject({ version: '11', fatFinger: '110' });
    expect((await admin.riskHistory(operator(), marketId)).map((row) => row.version)).toEqual(
      Array.from({ length: 11 }, (_, i) => String(i + 1)),
    );
  });

  it('returns another account terminal order to an operator and writes one audit row', async () => {
    const filled = randomUUID();
    await db.sql`INSERT INTO trade.orders (
      id, user_id, market_id, client_order_id, side, type, price, qty, filled_qty, status, tif, hold_asset, hold_amount, fee_discount_bps, created_at
    ) VALUES
      (${filled}, ${BOB}, ${marketId}, 'filled-1', 'buy', 'limit', 10, 2, 2, 'filled', 'GTC', 'USDT', 20, 0, '2026-10-01T00:00:00Z')`;
    await db.sql`INSERT INTO trade.fills (
      id, order_id, counter_order_id, market_id, user_id, side, liquidity, price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
    ) VALUES (
      ${randomUUID()}, ${filled}, ${randomUUID()}, ${marketId}, ${BOB}, 'buy', 'taker', 10, 2, 20, 'USDT', 0, 0, 1
    )`;
    const before = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.operator_audit`;
    const got = await admin.getOrder(operator(), filled);
    expect(got.order.user_id).toBe(BOB);
    expect(got.order.status).toBe('filled');
    expect(got.fills).toHaveLength(1);
    expect(got.order.holdReference.purpose).toBe(`order:${filled}`);
    const after = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.operator_audit WHERE kind = 'orders.get'`;
    expect(Number(after[0]?.n) - Number(before[0]?.n ?? 0)).toBe(1);
    await expect(admin.getOrder(customer(), filled)).rejects.toBeInstanceOf(AuthError);
  });

  it('feeds operator actions and refuses a customer or an edit', async () => {
    const reason = 'publish the ceiling';
    const limits = { ...BLANK_LIMITS, fatFinger: '10' };
    allow({
      approvalId: 'feed-risk',
      actionType: 'trade.risk_set',
      operationId: 'op-feed-risk',
      targetId: marketId,
      expectedVersion: '0',
      body: { actionType: 'trade.risk_set', market: marketId, limits, expectedVersion: '0', reason },
    });
    await admin.riskSet(operatorWriter(), {
      market: marketId,
      limits,
      expectedVersion: '0',
      reason,
      approvalId: 'feed-risk',
      operationId: 'op-feed-risk',
    });
    const controls = new TradingControls(db.sql, { check: async () => 'enabled' }, null);
    const actor = {
      principal: { ...principalFor(OP, ['admin:read']), mfa: true },
      region: 'XX' as const,
      service: null,
      requestId: randomUUID(),
    };
    await controls.change(actor, {
      requestId: randomUUID(),
      target: { area: 'trading', userId: ALICE },
      action: 'restrict',
      reason: 'Operator investigation',
      expectedVersion: '0',
    });
    const orderId = randomUUID();
    await db.sql`INSERT INTO trade.orders (
      id, user_id, market_id, client_order_id, side, type, price, qty, status, tif, hold_asset, hold_amount
    ) VALUES (
      ${orderId}, ${ALICE}, ${marketId}, 'feed-order', 'buy', 'limit', 10, 1, 'cancelled', 'GTC', 'USDT', 10
    )`;
    await admin.getOrder(operator(), orderId);
    const feed = await admin.auditFeed(operator(), { limit: 50 });
    const kinds = feed.rows.map((row) => row.kind);
    for (const kind of ['risk_limit.set', 'restriction.apply', 'orders.get']) {
      expect(kinds).toContain(kind);
    }
    const risk = feed.rows.find((row) => row.kind === 'risk_limit.set');
    expect(risk).toMatchObject({ operatorId: OP, approverId: APPROVER, reason });
    expect(risk?.occurredAt).toMatch(/^\d{4}-/);
    await expect(admin.auditFeed(customer(), { limit: 10 })).rejects.toBeInstanceOf(AuthError);
    await expect(db.sql`UPDATE trade.operator_audit SET reason = 'tamper'`).rejects.toThrow(/append-only/);
  });

  it('requires a trading.restrict approval only when the identity flag is on', async () => {
    const controls = new TradingControls(db.sql, { check: async () => 'enabled' }, null);
    const actor = {
      principal: { ...principalFor(OP, ['admin:read']), mfa: true },
      region: 'XX' as const,
      service: null,
      requestId: randomUUID(),
    };
    const command = (requestId: string, version = '0') => ({
      requestId,
      target: { area: 'trading' as const, userId: ALICE },
      action: 'restrict' as const,
      reason: 'Operator investigation',
      expectedVersion: version,
    });
    expect(await controls.change(actor, command(randomUUID()))).toMatchObject({ outcome: 'changed', after: { restricted: true } });
    await controls.change(actor, { ...command(randomUUID(), '1'), action: 'restore' });
    process.env.IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL = 'true';
    const local = new MemoryApprovalBook();
    bindTradingRestrictApprovals(local);
    const refused = await controls.change(actor, command(randomUUID(), '2'));
    expect(refused).toMatchObject({ outcome: 'refused', code: 'restriction_no_four_eyes' });
    const [state] = await db.sql<Array<{ version: string; restricted: boolean }>>`
      SELECT version::text, restricted FROM trade.account_restrictions WHERE user_id = ${ALICE}`;
    expect(state).toMatchObject({ version: '2', restricted: false });
    const body = {
      actionType: 'trading.restrict',
      userId: ALICE,
      action: 'restrict',
      reason: 'Operator investigation',
      expectedVersion: '2',
    };
    local.put({
      approvalId: 'restrict-1',
      actionType: 'trading.restrict',
      targetService: 'svc-trade',
      targetId: ALICE,
      expectedVersion: '2',
      payloadHash: payloadHash(body),
      requesterId: OP,
      approverId: APPROVER,
    });
    expect(await controls.change(actor, command(randomUUID(), '2'), 'restrict-1')).toMatchObject({
      outcome: 'changed',
      after: { restricted: true, version: '3' },
    });
  });

  it('refuses operator writes that hold only admin:read and changes nothing', async () => {
    const reader = operator();
    await expect(
      admin.riskSet(reader, {
        market: marketId,
        limits: { ...BLANK_LIMITS, fatFinger: '1' },
        expectedVersion: '0',
        reason: 'read only',
        approvalId: 'x',
        operationId: 'op-x',
      }),
    ).rejects.toBeInstanceOf(AuthError);
    const [risk] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.operator_risk_limits`;
    const [requests] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.operator_requests`;
    expect(risk?.n).toBe('0');
    expect(requests?.n).toBe('0');
  });

  it('router refuses risk.set on admin:read and serves risk.get', async () => {
    const caller = tradeOpsAdminRouter(admin).createCaller({
      principal: principalFor(OP, ['admin:read']),
      region: 'XX',
      service: null,
      requestId: randomUUID(),
    });
    await expect(
      caller.risk.set({
        market: marketId,
        limits: BLANK_LIMITS,
        expectedVersion: '0',
        reason: 'read only set',
        approvalId: 'router-risk',
        operationId: 'op-router-risk',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const [risk] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM trade.operator_risk_limits`;
    expect(risk?.n).toBe('0');
    await expect(caller.risk.get({ market: marketId })).resolves.toMatchObject({
      marketId,
      version: '0',
      fatFinger: null,
      collar: null,
    });
  });
});
