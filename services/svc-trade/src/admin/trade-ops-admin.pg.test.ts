import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, orderHoldAccount, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { AuthError } from '@intafaced/auth';
import { TradeService, layeredTradeService } from '../controls/test-admission.js';
import { TradeError } from '../spot/types.js';
import { READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor, PUBLISHED_TEST_FEE_SCHEDULE } from '../spot/testing.js';
import { MemoryApprovalBook, payloadHash } from './common.js';
import { TradeOpsAdmin } from './service.js';
import { BUST_ACTION_TYPE, bustApprovalBody } from './bust.js';
import { tradeOpsAdminRouter } from './router.js';
import { bindTradingRestrictApprovals } from './trading-restrict.js';
import { withBracketPlace } from '../spot/bracket-place.js';
import { withOcoPlace } from '../spot/oco-place.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const LayeredTradeService = layeredTradeService(withBracketPlace, withOcoPlace);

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
  let trade: TradeService;
  let ledger: MemoryLedger;
  let matching: StubMatching;
  let book: MemoryApprovalBook;
  let admin: TradeOpsAdmin;
  let marketId = '';
  let otherMarketId = '';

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
      trade.operator_mm_seed,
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
    ledger = new MemoryLedger();
    matching = new StubMatching();
    trade = new LayeredTradeService(db.sql, tradeLedgerOver(ledger), matching, new StubPerks(), new MemoryEventBus('svc-trade'), {
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      marketSlippageCapBps: 150,
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
    });
    const btc = await trade.listMarket({
      symbol: 'BTC/USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.0001'),
      minQty: amt('0.0001'),
      maxQty: amt('1000'),
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
    const eth = await trade.listMarket({
      symbol: 'ETH/USDT',
      baseAsset: 'ETH',
      quoteAsset: 'USDT',
      tickSize: amt('0.01'),
      lotSize: amt('0.001'),
      minQty: amt('0.001'),
      maxQty: null,
      minNotional: amt('1'),
      makerBps: 10,
      takerBps: 20,
    });
    marketId = btc.id;
    otherMarketId = eth.id;
    book = new MemoryApprovalBook();
    admin = new TradeOpsAdmin({
      sql: db.sql,
      approvals: book,
      reconcileOrder: (orderId) => trade.reconcileOrder(orderId),
      cancelOrder: async (orderId, userId) => {
        await trade.cancelOrder(principalFor(userId), orderId);
      },
    });
  });

  afterEach(() => {
    delete process.env.IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL;
    delete process.env.TRADE_RECONCILE_JOBS_ENABLED;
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

  async function fund(userId: string, amount: string): Promise<void> {
    await ledger.post(recipes.deposit({ userId, assetId: 'USDT', amount: amt(amount), rail: 'test', railRef: randomUUID() }));
  }

  async function held(userId: string, orderId: string): Promise<string> {
    return formatAmount((await ledger.balance(orderHoldAccount(userId, 'USDT', orderId))).amount);
  }

  it('cancels one market, releases those holds, and leaves the other market', async () => {
    await fund(ALICE, '10000');
    await fund(BOB, '10000');
    const a = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('100'),
      clientOrderId: 'a-btc',
    });
    const b = await trade.placeOrder(principalFor(BOB), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('90'),
      clientOrderId: 'b-btc',
    });
    const other = await trade.placeOrder(principalFor(ALICE), {
      marketId: otherMarketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('50'),
      clientOrderId: 'a-eth',
    });
    expect(await held(ALICE, a.id)).toBe('100');
    expect(await held(BOB, b.id)).toBe('90');
    const reason = 'clear the btc book';
    const scope = `market:${marketId}|account:`;
    allow({
      approvalId: 'appr-cancel',
      actionType: 'trade.mass_cancel',
      targetId: scope,
      expectedVersion: '0',
      body: { actionType: 'trade.mass_cancel', scope, reason },
    });
    const first = await admin.massCancel(operatorWriter(), {
      market: marketId,
      reason,
      approvalId: 'appr-cancel',
      clientRequestId: 'cancel-btc',
    });
    expect(first.results.map((row) => row.orderId).sort()).toEqual([a.id, b.id].sort());
    expect(first.results.every((row) => row.ok)).toBe(true);
    expect(await held(ALICE, a.id)).toBe('0');
    expect(await held(BOB, b.id)).toBe('0');
    expect(await held(ALICE, other.id)).toBe('50');
    const again = await admin.massCancel(operatorWriter(), {
      market: marketId,
      reason,
      approvalId: 'appr-cancel',
      clientRequestId: 'cancel-btc',
    });
    expect(again).toEqual(first);
    expect((await trade.findOrder(other.id))?.status).toBe('open');
  });

  it('refuses a missing, reused, or mismatched approval and cancels nothing', async () => {
    await fund(ALICE, '1000');
    const order = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('10'),
      clientOrderId: 'keep',
    });
    const reason = 'should not run';
    await expect(
      admin.massCancel(operatorWriter(), { market: marketId, reason, approvalId: 'missing', clientRequestId: 'c1' }),
    ).rejects.toMatchObject({ code: 'approval_missing' });
    allow({
      approvalId: 'bad-hash',
      actionType: 'trade.mass_cancel',
      targetId: 'somewhere-else',
      expectedVersion: '0',
      body: { actionType: 'trade.mass_cancel', scope: 'nope', reason },
    });
    await expect(
      admin.massCancel(operatorWriter(), { market: marketId, reason, approvalId: 'bad-hash', clientRequestId: 'c2' }),
    ).rejects.toMatchObject({ code: 'approval_mismatch' });
    const scope = `market:${marketId}|account:`;
    allow({
      approvalId: 'once',
      actionType: 'trade.mass_cancel',
      targetId: scope,
      expectedVersion: '0',
      body: { actionType: 'trade.mass_cancel', scope, reason: 'real clear' },
    });
    await admin.massCancel(operatorWriter(), {
      market: marketId,
      reason: 'real clear',
      approvalId: 'once',
      clientRequestId: 'c3',
    });
    await fund(ALICE, '1000');
    const later = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('10'),
      clientOrderId: 'later',
    });
    await expect(
      admin.massCancel(operatorWriter(), { market: marketId, reason: 'real clear', approvalId: 'once', clientRequestId: 'c4' }),
    ).rejects.toMatchObject({ code: 'approval_reused' });
    expect((await trade.findOrder(later.id))?.status).toBe('open');
    expect((await trade.findOrder(order.id))?.status).toBe('cancelled');
  });

  it('reports one failing order and still cancels the rest', async () => {
    await fund(ALICE, '5000');
    const ok = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('10'),
      clientOrderId: 'ok-order',
    });
    const bad = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('11'),
      clientOrderId: 'bad-order',
    });
    const local = new TradeOpsAdmin({
      sql: db.sql,
      approvals: book,
      reconcileOrder: (orderId) => trade.reconcileOrder(orderId),
      cancelOrder: async (orderId, userId) => {
        if (orderId === bad.id) throw new TradeError('matching refused this one', 'trade.order_not_open');
        await trade.cancelOrder(principalFor(userId), orderId);
      },
    });
    const reason = 'partial clear';
    const scope = `market:${marketId}|account:`;
    allow({
      approvalId: 'partial',
      actionType: 'trade.mass_cancel',
      targetId: scope,
      expectedVersion: '0',
      body: { actionType: 'trade.mass_cancel', scope, reason },
    });
    const result = await local.massCancel(operatorWriter(), {
      market: marketId,
      reason,
      approvalId: 'partial',
      clientRequestId: 'partial-1',
    });
    expect(result.results.find((row) => row.orderId === ok.id)).toMatchObject({ ok: true });
    expect(result.results.find((row) => row.orderId === bad.id)).toMatchObject({ ok: false, code: 'trade.order_not_open' });
    expect(await held(ALICE, ok.id)).toBe('0');
    expect(await held(ALICE, bad.id)).toBe('11');
  });

  it('refuses a whole-venue cancel and a session without admin:read', async () => {
    await expect(
      admin.massCancel(operatorWriter(), { reason: 'everything', approvalId: 'x', clientRequestId: 'venue' }),
    ).rejects.toMatchObject({
      code: 'mass_cancel_venue_refused',
    });
    await expect(
      admin.massCancel(customer(), { market: marketId, reason: 'nope', approvalId: 'x', clientRequestId: 'cust' }),
    ).rejects.toBeInstanceOf(AuthError);
  });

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

  describe('trade bust (J-cex-spot-18 #4)', () => {
    async function filledOrder(): Promise<string> {
      await fund(ALICE, '1000');
      const order = await trade.placeOrder(principalFor(ALICE), {
        marketId,
        side: 'buy',
        type: 'limit',
        qty: amt('1'),
        price: amt('100'),
        clientOrderId: 'bust-me',
      });
      await db.sql`INSERT INTO trade.fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity, price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence
      ) VALUES (
        ${randomUUID()}, ${order.id}, ${randomUUID()}, ${marketId}, ${ALICE}, 'buy', 'taker', 100, 0.5, 50, 'USDT', 0, 0, 5
      )`;
      return order.id;
    }
    const reason = 'TEST customer reported a wrong fill';

    it('with a second operator approval, refuses trade_bust_recipe_missing, moves nothing and audits both operators once', async () => {
      const orderId = await filledOrder();
      const holdBefore = await held(ALICE, orderId);
      const fillsBefore = await db.sql<Array<{ id: string }>>`SELECT id FROM trade.fills WHERE order_id = ${orderId}`;
      allow({
        approvalId: 'bust-1',
        actionType: BUST_ACTION_TYPE,
        targetId: orderId,
        expectedVersion: '1',
        body: bustApprovalBody({ orderId, expectedVersion: '1', reason }),
        operationId: 'bust-req-1',
      });
      await expect(
        admin.bust(operatorWriter(), { orderId, approvalId: 'bust-1', clientRequestId: 'bust-req-1', reason }),
      ).rejects.toMatchObject({ code: 'trade_bust_recipe_missing' });
      expect(await held(ALICE, orderId)).toBe(holdBefore);
      expect(await db.sql`SELECT id FROM trade.fills WHERE order_id = ${orderId}`).toEqual(fillsBefore);
      const audit = await db.sql<Array<{ operator_id: string; approver_id: string; account_id: string }>>`
        SELECT operator_id::text, approver_id::text, account_id::text FROM trade.operator_audit WHERE kind = 'orders.bust_refused'`;
      expect(audit).toEqual([{ operator_id: OP, approver_id: APPROVER, account_id: ALICE }]);
      const [detail] = await db.sql<Array<{ detail: { requesterId: string; code: string } }>>`
        SELECT detail FROM trade.operator_audit WHERE kind = 'orders.bust_refused'`;
      expect(detail!.detail).toMatchObject({ requesterId: OP, code: 'trade_bust_recipe_missing' });
      await expect(
        admin.bust(operatorWriter(), { orderId, approvalId: 'bust-1', clientRequestId: 'bust-req-1', reason }),
      ).rejects.toMatchObject({ code: 'approval_reused' });
      expect(await db.sql`SELECT 1 FROM trade.operator_audit WHERE kind = 'orders.bust_refused'`).toHaveLength(1);
    });

    it('refuses when the operator carrying it out is the one who approved it, and records the proposer', async () => {
      const orderId = await filledOrder();
      book.put({
        approvalId: 'bust-self',
        actionType: BUST_ACTION_TYPE,
        targetService: 'svc-trade',
        targetId: orderId,
        expectedVersion: '1',
        payloadHash: payloadHash(bustApprovalBody({ orderId, expectedVersion: '1', reason })),
        requesterId: BOB,
        approverId: OP,
      });
      await expect(
        admin.bust(operatorWriter(), { orderId, approvalId: 'bust-self', clientRequestId: 'bust-self-1', reason }),
      ).rejects.toMatchObject({ code: 'approval_executor_is_approver' });
      const [row] = await db.sql<Array<{ approver_id: string; detail: { requesterId: string; code: string } }>>`
        SELECT approver_id::text, detail FROM trade.operator_audit WHERE kind = 'orders.bust_refused'`;
      expect(row).toMatchObject({ approver_id: OP, detail: { requesterId: BOB, code: 'approval_executor_is_approver' } });
    });

    it('refuses with no approval, with an approval for another reason, for an order with no fill, and for a reader', async () => {
      await fund(ALICE, '1000');
      const unfilled = await trade.placeOrder(principalFor(ALICE), {
        marketId,
        side: 'buy',
        type: 'limit',
        qty: amt('1'),
        price: amt('90'),
        clientOrderId: 'bust-unfilled',
      });
      const orderId = await filledOrder();
      await expect(
        admin.bust(operatorWriter(), { orderId, approvalId: 'none', clientRequestId: 'bust-req-2', reason }),
      ).rejects.toMatchObject({ code: 'approval_missing' });
      allow({
        approvalId: 'bust-other',
        actionType: BUST_ACTION_TYPE,
        targetId: orderId,
        expectedVersion: '1',
        body: bustApprovalBody({ orderId, expectedVersion: '1', reason: 'TEST a different reason' }),
      });
      await expect(
        admin.bust(operatorWriter(), { orderId, approvalId: 'bust-other', clientRequestId: 'bust-req-3', reason }),
      ).rejects.toMatchObject({ code: 'approval_mismatch' });
      await expect(
        admin.bust(operatorWriter(), { orderId: unfilled.id, approvalId: 'x', clientRequestId: 'bust-req-4', reason }),
      ).rejects.toMatchObject({ code: 'trade_bust_no_fill' });
      await expect(admin.bust(operator(), { orderId, approvalId: 'x', clientRequestId: 'bust-req-5', reason })).rejects.toBeInstanceOf(
        AuthError,
      );
      expect(await db.sql`SELECT 1 FROM trade.operator_audit WHERE kind = 'orders.bust_refused'`).toHaveLength(0);
    });
  });

  it('refuses operator writes that hold only admin:read and changes nothing', async () => {
    await fund(ALICE, '1000');
    const order = await trade.placeOrder(principalFor(ALICE), {
      marketId,
      side: 'buy',
      type: 'limit',
      qty: amt('1'),
      price: amt('10'),
      clientOrderId: 'read-only-hold',
    });
    expect(await held(ALICE, order.id)).toBe('10');
    const reader = operator();
    await expect(
      admin.massCancel(reader, { market: marketId, reason: 'read only', approvalId: 'x', clientRequestId: 'ro-cancel' }),
    ).rejects.toBeInstanceOf(AuthError);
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
    await expect(admin.startReconcileSweep(reader, { clientRequestId: 'ro-sweep', reason: 'TEST sweep' })).rejects.toBeInstanceOf(
      AuthError,
    );
    expect((await trade.findOrder(order.id))?.status).toBe('open');
    expect(await held(ALICE, order.id)).toBe('10');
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
