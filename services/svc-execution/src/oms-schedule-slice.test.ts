import { describe, expect, it } from 'vitest';
import { ZERO } from '@intafaced/ledger-client';
import type { SubmitRequest, VenueExecution } from '@intafaced/venue-adapter';
import { type EmsOrderStore } from './oms-ems-store.js';
import { InMemoryApprovedAlgoParentStore, type ApprovedAlgoParent, type RetainedAlgoSchedule } from './oms-start.js';
import { scheduleSliceLiveAlgoParent } from './oms-schedule-slice.js';
import type { OmsSubmitFn } from './oms-trade-submit.js';

const OP = '33333333-3333-4333-8333-333333333333';
const STARTED_AT = '2026-08-25T00:00:00.000Z';
const START = new Date(STARTED_AT);
const INTERVAL = 10_000;
const AT_SECOND = new Date(START.getTime() + INTERVAL);

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: INTERVAL, slicesPlanned: 6, participationBps: null };
}

function retainedVwap(): RetainedAlgoSchedule {
  return { durationMs: 120_000, sliceIntervalMs: 15_000, slicesPlanned: 8, participationBps: null };
}

function retainedPov(): RetainedAlgoSchedule {
  return { durationMs: 90_000, sliceIntervalMs: 5_000, slicesPlanned: 18, participationBps: 150 };
}

function live(over: Partial<ApprovedAlgoParent> & Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'>): ApprovedAlgoParent {
  const schedule = over.schedule ?? (over.kind === 'pov' ? retainedPov() : over.kind === 'vwap' ? retainedVwap() : retainedTwap());
  return {
    status: 'running',
    startedAt: STARTED_AT,
    executionOwner: OP,
    residual: { remaining: leftover },
    ...over,
    schedule,
  };
}

function ack(req: SubmitRequest): VenueExecution {
  return {
    venueId: 'street',
    venueOrderId: 'v-sched-1',
    filledAmount: req.amount,
    averagePrice: req.limitPrice,
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status: 'filled',
    executedAt: START,
  };
}

function trackingSubmit(): { calls: SubmitRequest[]; submit: OmsSubmitFn } {
  const calls: SubmitRequest[] = [];
  return {
    calls,
    submit: async (req) => {
      calls.push(req);
      return ack(req);
    },
  };
}

function storeThatDropsRecords(): EmsOrderStore {
  return {
    record() {},
    get() {
      return null;
    },
    getByReconciliationKey() {
      return null;
    },
    list() {
      return [];
    },
  };
}

const leftover = '10';
const sliceFields = {
  amount: '0.5',
  venueId: 'street',
  symbol: 'BTC/USDT',
  side: 'buy' as const,
  limitPrice: '100',
  parentCap: '100',
};

describe('scheduleSliceLiveAlgoParent', () => {
  it('a missing ems store refuses before a slice is submitted', async () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap' }));
    const street = trackingSubmit();
    const first = await scheduleSliceLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      ...sliceFields,
      now: START,
      parentStore,
      submit: street.submit,
    });
    expect(first).toMatchObject({ ok: false, reason: 'ems_store_unwired' });
    expect(first).not.toMatchObject({ scheduled: true, sliceIndex: 0, dueAt: STARTED_AT });
    expect(street.calls).toEqual([]);
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe(leftover);

    const again = await scheduleSliceLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      ...sliceFields,
      now: AT_SECOND,
      parentStore,
      submit: street.submit,
    });
    expect(again).toMatchObject({ ok: false, reason: 'ems_store_unwired' });
    expect(street.calls).toEqual([]);
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe(leftover);
  });

  it('a record that does not keep the child is not scheduled', async () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap' }));
    const street = trackingSubmit();
    const emsStore = storeThatDropsRecords();
    const result = await scheduleSliceLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      ...sliceFields,
      now: START,
      parentStore,
      submit: street.submit,
      emsStore,
    });
    expect(result).toMatchObject({ ok: false, reason: 'child_not_retained' });
    expect(result).not.toMatchObject({ scheduled: true });
    expect(emsStore.list({ parentClientOrderId: 'parent-twap' })).toEqual([]);
    expect(street.calls).toHaveLength(0);
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe(leftover);
  });
});
