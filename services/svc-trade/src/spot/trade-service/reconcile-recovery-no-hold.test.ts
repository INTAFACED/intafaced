import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { fakeSql, partial } from '@intafaced/service-kit/testing';
import { reconcileOrder } from './reconcile.js';
import { StubMatching, SubmitUnknownThenAbsentMatching } from '../testing.js';
import type { OrderRecord } from '../types.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { tradeLedgerOver } from '../../trade-ledger.js';

describe('reconcileOrder: recovery_required + live on engine + zero hold', () => {
  it('cancels the live unfunded order on the matching engine instead of leaving free book risk (#10044)', async () => {
    const orderId = '11111111-1111-4111-8111-111111111101';
    const marketId = '22222222-2222-4222-8222-222222222201';
    const userId = '33333333-3333-4333-8333-333333333301';

    const order = partial<OrderRecord>({
      id: orderId,
      userId,
      marketId,
      clientOrderId: 'reconcile-recovery-no-hold',
      side: 'buy',
      type: 'limit',
      price: amt('100'),
      qty: amt('2'),
      filledQty: 0n,
      status: 'recovery_required',
      tif: 'GTC',
      holdAsset: 'USDT',
      holdAmount: amt('200'),
      feeDiscountBps: 0,
      feeTier: 'regular',
      feeCurrency: null,
      feeIfcDiscountBps: null,
      protectionPrice: null,
      recoveryReason: 'RECONCILIATION_REQUIRED',
      reconciliationKey: `trade.order.reconcile:${orderId}:RECONCILIATION_REQUIRED`,
      createdAt: new Date('2026-11-20T00:00:00Z'),
    });

    const ledger = tradeLedgerOver(new MemoryLedger());
    const matching = new StubMatching().scriptLive(orderId, marketId, '2', 1, userId);

    let finalizedStatus: string | null = null;
    const svc = partial<TradeServiceInternal>({
      sql: fakeSql<TradeServiceInternal['sql']>(),
      ledger,
      matching,
      findOrder: async () => ({ ...order, status: (finalizedStatus ?? order.status) as OrderRecord['status'] }),
      finalize: async (_id, status) => {
        finalizedStatus = status;
      },
    });

    const result = await reconcileOrder(svc, orderId);

    expect(result.case).toBe('recovery_required_no_hold');
    expect(result.engineLive).toBe(true);
    expect(result.detail).toContain('cancelled free book risk');
    expect(matching.cancelledOrders).toContain(orderId);
    expect((await matching.listOrders(marketId, orderId)).orders).toHaveLength(0);
    expect(finalizedStatus).toBe('cancelled');
  });
});

describe('reconcileOrder: zero hold + live on engine + the engine refuses the cancel (#11690)', () => {
  for (const status of ['recovery_required', 'open'] as const) {
    it(`${status}: leaves the row unfinalized and fails closed naming the refused cancel`, async () => {
      const orderId = '11111111-1111-4111-8111-111111111102';
      const marketId = '22222222-2222-4222-8222-222222222202';
      const userId = '33333333-3333-4333-8333-333333333302';
      const order = partial<OrderRecord>({
        id: orderId,
        userId,
        marketId,
        clientOrderId: 'reconcile-no-hold-cancel-refused',
        side: 'buy',
        type: 'limit',
        price: amt('100'),
        qty: amt('2'),
        filledQty: 0n,
        status,
        tif: 'GTC',
        holdAsset: 'USDT',
        holdAmount: amt('200'),
        recoveryReason: status === 'recovery_required' ? 'RECONCILIATION_REQUIRED' : null,
        createdAt: new Date('2026-11-20T00:00:00Z'),
      });
      const matching = new SubmitUnknownThenAbsentMatching().scriptLive(orderId, marketId, '2', 1, userId);
      const finalized: string[] = [];
      const svc = partial<TradeServiceInternal>({
        sql: fakeSql<TradeServiceInternal['sql']>(),
        ledger: tradeLedgerOver(new MemoryLedger()),
        matching,
        findOrder: async () => order,
        finalize: async (_id, s) => {
          finalized.push(s);
        },
      });

      const result = await reconcileOrder(svc, orderId);

      expect(matching.cancelledOrders).toEqual([orderId]);
      expect(finalized).toEqual([]);
      expect(result.case).toBe(status === 'recovery_required' ? 'recovery_required_no_hold' : 'open_engine_no_hold');
      expect(result.action).toBe('fail_closed');
      expect(result.engineLive).toBe(true);
      expect(result.detail).toContain('cancel took nothing off the book');
    });
  }
});
