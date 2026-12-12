import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { SubmitRequest, VenueExecution } from '@intafaced/venue-adapter';
import { executeOmsRoute, type OmsSubmitFn } from './oms-execute.js';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { InMemoryAlgoPauseStore } from './oms-pause.js';
import { latencyGradeWire, type OmsPlanVenue } from './oms-plan.js';

function completeVenue(over: Partial<OmsPlanVenue> & Pick<OmsPlanVenue, 'id' | 'price'>): OmsPlanVenue {
  return {
    kind: 'external-cex',
    amount: '10',
    feeBps: 10,
    costTerms: {
      feeBps: 10,
      expectedImpactBps: 5,
      transferCostBps: 2,
      latencyGrade: latencyGradeWire(over.id),
    },
    ...over,
  };
}

class FakeSource {
  readonly calls: SubmitRequest[] = [];
  readonly id: string;
  private readonly failWith?: Error;
  private readonly status: VenueExecution['status'];

  constructor(id: string, opts: { failWith?: Error; status?: VenueExecution['status'] } = {}) {
    this.id = id;
    this.failWith = opts.failWith;
    this.status = opts.status ?? 'filled';
  }

  submit: OmsSubmitFn = async (req) => {
    this.calls.push(req);
    if (this.failWith) throw this.failWith;
    return {
      venueId: this.id,
      venueOrderId: `v-${this.id}`,
      filledAmount: req.amount,
      averagePrice: req.limitPrice,
      feeAmount: parseAmount('0'),
      feeAsset: 'USDT',
      status: this.status,
      executedAt: new Date('2026-08-17T00:00:00.000Z'),
    };
  };
}

describe('executeOmsRoute', () => {
  it('fences an idempotent retry when a child drain is already CANCELED and keeps the stored execution', async () => {
    const street = new FakeSource('street');
    const store = new InMemoryEmsOrderStore();
    const input = {
      symbol: 'BTC/USDT',
      side: 'buy' as const,
      amount: '1',
      parentClientOrderId: 'parent-canceled-retry',
      executionGroupId: 'group-canceled-retry',
      venues: [completeVenue({ id: 'street', price: '100' })],
      submitByVenue: { street: street.submit },
      emsStore: store,
    };
    const first = await executeOmsRoute(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const clientOrderId = first.children[0]!.clientOrderId;
    const stored = store.get(clientOrderId);
    expect(stored?.execution?.venueOrderId).toBe('v-street');
    expect(stored?.execution?.status).toBe('filled');
    store.record({ ...stored!, state: 'CANCELED' });

    const retry = await executeOmsRoute(input);
    expect(retry).toMatchObject({ ok: false, reason: 'submit_failed', outcome: 'OUTCOME_UNKNOWN' });
    if (retry.ok || retry.reason !== 'submit_failed') return;
    expect(retry.children[0]).toMatchObject({
      outcome: 'OUTCOME_UNKNOWN',
      state: 'CANCELED',
      clientOrderId,
    });
    expect(retry.children[0]?.execution).toEqual(stored!.execution);
    expect(street.calls).toHaveLength(1);
    expect(store.get(clientOrderId)?.state).toBe('CANCELED');
    expect(store.get(clientOrderId)?.execution?.venueOrderId).toBe('v-street');
  });

  it('keeps legs already submitted when a later leg finds the algo paused', async () => {
    const pauseStore = new InMemoryAlgoPauseStore();
    const emsStore = new InMemoryEmsOrderStore();
    const first = new FakeSource('first');
    const later = new FakeSource('later');
    const parentClientOrderId = 'parent-pause-later';
    const result = await executeOmsRoute({
      symbol: 'BTC/USDT',
      side: 'buy',
      amount: '2',
      parentClientOrderId,
      executionGroupId: 'group-pause-later',
      venues: [completeVenue({ id: 'first', price: '100', amount: '1' }), completeVenue({ id: 'later', price: '100', amount: '1' })],
      submitByVenue: {
        first: async (req) => {
          const execution = await first.submit(req);
          pauseStore.pause({ kind: 'parent', id: parentClientOrderId });
          return execution;
        },
        later: later.submit,
      },
      emsStore,
      pauseStore,
    });
    expect(result).toMatchObject({ ok: false, reason: 'algo_paused' });
    expect(later.calls).toHaveLength(0);
    expect(first.calls).toHaveLength(1);
    if (result.ok || result.reason !== 'algo_paused') return;
    expect(result.executions).toEqual([
      {
        venueId: 'first',
        venueOrderId: 'v-first',
        filledAmount: parseAmount('1'),
        averagePrice: parseAmount('100'),
        feeAmount: parseAmount('0'),
        feeAsset: 'USDT',
        status: 'filled',
        executedAt: new Date('2026-08-17T00:00:00.000Z'),
      },
    ]);
    expect(result.children).toMatchObject([{ venueId: 'first', outcome: 'APPLIED', execution: result.executions[0] }]);
    expect(emsStore.get(result.children[0]!.clientOrderId)?.execution?.venueOrderId).toBe('v-first');
  });

  // Catches: a missing or blank buying power read as '0' or any invented figure so worst-case pre-trade risk goes ahead and submits; the field is typed string | null so types allow both, and no existing test sends an unset buying power.
  it('refuses a null or blank buying power as buying_power_unset before submit', async () => {
    const venue = new FakeSource('bp-venue');
    for (const buyingPower of [null, '']) {
      const res = await executeOmsRoute({
        symbol: 'BTC/USDT',
        side: 'buy',
        amount: '1',
        parentClientOrderId: 'bp-unset-parent',
        buyingPower,
        venues: [completeVenue({ id: 'bp-venue', price: '100' })],
        submitByVenue: { 'bp-venue': venue.submit },
        emsStore: new InMemoryEmsOrderStore(),
      });
      expect(res, String(buyingPower)).toMatchObject({ ok: false, reason: 'buying_power_unset' });
    }
    expect(venue.calls).toHaveLength(0);
  });

  it('refuses an overlapping execute with the same parent and a different side', async () => {
    const buyVenue = new FakeSource('street');
    const sellVenue = new FakeSource('street');
    const store = new InMemoryEmsOrderStore();
    const shared = {
      symbol: 'BTC/USDT',
      amount: '1',
      parentClientOrderId: 'parent-overlap',
      executionGroupId: 'group-overlap',
      venues: [completeVenue({ id: 'street', price: '100' })],
      emsStore: store,
    };
    const buyPromise = executeOmsRoute({
      ...shared,
      side: 'buy',
      submitByVenue: { street: buyVenue.submit },
    });
    const sellPromise = executeOmsRoute({
      ...shared,
      side: 'sell',
      submitByVenue: { street: sellVenue.submit },
    });
    const [buyResult, sellResult] = await Promise.all([buyPromise, sellPromise]);
    const results = [buyResult, sellResult];
    const successes = results.filter((result) => result.ok);
    const conflicts = results.filter((result) => !result.ok && result.reason === 'identity_conflict');

    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ ok: false, reason: 'identity_conflict', executions: [] });
    expect(buyVenue.calls.length + sellVenue.calls.length).toBe(1);
    if (buyVenue.calls.length === 1) {
      expect(buyVenue.calls[0]?.side).toBe('buy');
      expect(sellVenue.calls).toHaveLength(0);
      expect(buyResult.ok).toBe(true);
    } else {
      expect(sellVenue.calls[0]?.side).toBe('sell');
      expect(buyVenue.calls).toHaveLength(0);
      expect(sellResult.ok).toBe(true);
    }
  });
});
