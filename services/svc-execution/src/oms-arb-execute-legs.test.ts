import { parseAmount, ZERO } from '@intafaced/ledger-client';
import type { VenueExecution } from '@intafaced/venue-adapter';
import { describe, expect, it } from 'vitest';
import { executeOmsArbAtomicLegs } from './oms-arb-execute-legs.js';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import type { OmsSubmitFn } from './oms-trade-submit.js';

function executionFor(venueId: string, status: VenueExecution['status'] = 'filled'): VenueExecution {
  return {
    venueId,
    venueOrderId: `order-${venueId}`,
    filledAmount: parseAmount('1'),
    averagePrice: parseAmount(status === 'rejected' ? '0' : '100'),
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status,
    executedAt: new Date('2026-08-24T00:00:00.000Z'),
  };
}

function input(overrides: Partial<Parameters<typeof executeOmsArbAtomicLegs>[0]> = {}) {
  return {
    parentClientOrderId: 'arb-parent-1',
    executionGroupId: 'arb-group-1',
    symbol: 'BTC/USDT',
    amount: '1',
    buyVenueId: 'binance-spot',
    sellVenueId: 'bybit-spot',
    buyLimitPrice: '100',
    sellLimitPrice: '101',
    inventory: { prePositionedByVenue: { 'binance-spot': true, 'bybit-spot': true } },
    ...overrides,
  };
}

describe('executeOmsArbAtomicLegs', () => {
  it('refuses a blank or whitespace parent before plan or submit', async () => {
    const store = new InMemoryEmsOrderStore();
    let submits = 0;
    const submit: OmsSubmitFn = async (req) => {
      submits += 1;
      return executionFor(req.side === 'buy' ? 'binance-spot' : 'bybit-spot');
    };
    const venues = { 'binance-spot': submit, 'bybit-spot': submit };

    const whitespace = await executeOmsArbAtomicLegs(input({ parentClientOrderId: ' \t ', executionGroupId: ' \n ' }), venues, store);
    const empty = await executeOmsArbAtomicLegs(input({ parentClientOrderId: '', executionGroupId: '' }), venues, store);
    const unplanned = await executeOmsArbAtomicLegs(
      input({
        parentClientOrderId: '   ',
        executionGroupId: '   ',
        inventory: { prePositionedByVenue: { 'binance-spot': true, 'bybit-spot': false } },
      }),
      venues,
      store,
    );

    expect(whitespace).toMatchObject({
      ok: false,
      reason: 'missing_identity',
      parentClientOrderId: '',
      executionGroupId: '',
      executions: [],
      children: [],
    });
    expect(empty).toMatchObject({
      ok: false,
      reason: 'missing_identity',
      parentClientOrderId: '',
      executionGroupId: '',
      executions: [],
      children: [],
    });
    expect(unplanned).toMatchObject({
      ok: false,
      reason: 'missing_identity',
      parentClientOrderId: '',
      executionGroupId: '',
      executions: [],
      children: [],
    });
    expect(unplanned).not.toMatchObject({ reason: 'inventory_missing' });
    expect(submits).toBe(0);
    expect(store.list()).toEqual([]);
    expect(whitespace).not.toMatchObject({ reason: 'submit_failed' });
    expect(empty).not.toMatchObject({ reason: 'submit_failed' });
    const childIds = [...whitespace.children, ...empty.children].map((child) => child.clientOrderId);
    expect(childIds.filter((id) => id.startsWith('oms/'))).toEqual([]);
    expect(new Set(childIds).size).toBe(childIds.length);
  });

  it('refuses a blank, non-numeric, or non-positive amount before submit and does not fence a corrected retry', async () => {
    const cases = [
      { amount: '', label: 'blank' },
      { amount: '   ', label: 'whitespace' },
      { amount: 'not-a-number', label: 'non-numeric' },
      { amount: '0', label: 'zero' },
      { amount: '-1', label: 'negative' },
    ] as const;

    for (const { amount, label } of cases) {
      const store = new InMemoryEmsOrderStore();
      const seen: { side: string; amount: ReturnType<typeof parseAmount>; limitPrice: ReturnType<typeof parseAmount> }[] = [];
      let submits = 0;
      const submit: OmsSubmitFn = async (req) => {
        submits += 1;
        seen.push({ side: req.side, amount: req.amount, limitPrice: req.limitPrice });
        return executionFor(req.side === 'buy' ? 'binance-spot' : 'bybit-spot');
      };
      const venues = { 'binance-spot': submit, 'bybit-spot': submit };
      const parentClientOrderId = `arb-amount-${label}`;

      const refused = await executeOmsArbAtomicLegs(input({ amount, parentClientOrderId }), venues, store);
      expect(refused.ok).toBe(false);
      expect(refused).not.toMatchObject({ reason: 'submit_failed' });
      expect(refused).not.toMatchObject({ outcome: 'OUTCOME_UNKNOWN', state: 'SUBMIT_UNKNOWN' });
      if (!refused.ok) {
        expect(refused.children).toEqual([]);
        expect(refused.executions).toEqual([]);
      }
      expect(submits).toBe(0);
      expect(store.list()).toEqual([]);

      const retried = await executeOmsArbAtomicLegs(input({ amount: '1.5', parentClientOrderId }), venues, store);
      expect(retried.ok).toBe(true);
      expect(submits).toBe(2);
      expect(seen).toEqual([
        { side: 'buy', amount: parseAmount('1.5'), limitPrice: parseAmount('100') },
        { side: 'sell', amount: parseAmount('1.5'), limitPrice: parseAmount('101') },
      ]);
    }
  });

  it('checks the sell limit before the buy is sent', async () => {
    const cases = [
      { field: 'sell' as const, price: '', label: 'blank-sell' },
      { field: 'sell' as const, price: '   ', label: 'whitespace-sell' },
      { field: 'sell' as const, price: 'not-a-price', label: 'non-numeric-sell' },
      { field: 'buy' as const, price: '', label: 'blank-buy' },
      { field: 'buy' as const, price: 'not-a-price', label: 'non-numeric-buy' },
    ];

    for (const { field, price, label } of cases) {
      const store = new InMemoryEmsOrderStore();
      const seen: { side: string; amount: ReturnType<typeof parseAmount>; limitPrice: ReturnType<typeof parseAmount> }[] = [];
      const submit: OmsSubmitFn = async (req) => {
        seen.push({ side: req.side, amount: req.amount, limitPrice: req.limitPrice });
        return executionFor(req.side === 'buy' ? 'binance-spot' : 'bybit-spot');
      };
      const venues = { 'binance-spot': submit, 'bybit-spot': submit };
      const parentClientOrderId = `arb-limit-${label}`;
      const limits = field === 'sell' ? { sellLimitPrice: price } : { buyLimitPrice: price };

      const refused = await executeOmsArbAtomicLegs(input({ amount: '1.5', parentClientOrderId, ...limits }), venues, store);
      expect(seen).toEqual([]);
      expect(refused).toMatchObject({
        ok: false,
        reason: 'invalid_limit',
        parentClientOrderId,
        executions: [],
        children: [],
      });
      expect(refused).not.toMatchObject({ reason: 'submit_failed' });
      expect(refused).not.toMatchObject({ outcome: 'OUTCOME_UNKNOWN', state: 'SUBMIT_UNKNOWN' });
      expect(store.list()).toEqual([]);

      const retried = await executeOmsArbAtomicLegs(input({ amount: '1.5', parentClientOrderId }), venues, store);
      expect(retried.ok).toBe(true);
      expect(seen).toEqual([
        { side: 'buy', amount: parseAmount('1.5'), limitPrice: parseAmount('100') },
        { side: 'sell', amount: parseAmount('1.5'), limitPrice: parseAmount('101') },
      ]);
    }
  });
});
