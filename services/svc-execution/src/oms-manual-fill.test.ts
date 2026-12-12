import { describe, expect, it } from 'vitest';
import { recordManualChildFill, type ManualFillStore } from './oms-manual-fill.js';
import { InMemoryApprovedAlgoParentStore, type ApprovedAlgoParent, type RetainedAlgoSchedule } from './oms-start.js';

const OP = '33333333-3333-4333-8333-333333333333';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function live(over: Partial<ApprovedAlgoParent> & Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'>): ApprovedAlgoParent {
  return {
    status: 'approved',
    startedAt: null,
    residual: { remaining: '10' },
    ...over,
    schedule: over.schedule ?? retainedTwap(),
  };
}

const print = {
  clientOrderId: 'child-1',
  amount: '0.50',
  price: '100.00',
  side: 'buy' as const,
  parentCap: '100',
};

describe('recordManualChildFill', () => {
  it('record returning null leaves the parent residual unchanged and no fill on the trail', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap', residual: { remaining: '10.00' } }));
    const manualFillStore: ManualFillStore = {
      get: () => null,
      record: () => null,
    };
    expect(
      recordManualChildFill({
        parentClientOrderId: 'parent-twap',
        confirmerId: OP,
        parentStore,
        manualFillStore,
        ...print,
      }),
    ).toMatchObject({ ok: false, reason: 'already_recorded' });
    expect(manualFillStore.get('child-1')).toBeNull();
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe('10.00');
  });

  it('record throwing leaves the parent residual unchanged and no fill on the trail', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap', residual: { remaining: '10.00' } }));
    const manualFillStore: ManualFillStore = {
      get: () => null,
      record: () => {
        throw new Error('trail append failed');
      },
    };
    expect(() =>
      recordManualChildFill({
        parentClientOrderId: 'parent-twap',
        confirmerId: OP,
        parentStore,
        manualFillStore,
        ...print,
      }),
    ).toThrow(/trail append failed/);
    expect(manualFillStore.get('child-1')).toBeNull();
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe('10.00');
  });
});
