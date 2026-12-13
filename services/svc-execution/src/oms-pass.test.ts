import { describe, expect, it } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client';
import type { VenueExecution } from '@intafaced/venue-adapter';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { InMemoryFillConfirmStore } from './oms-fill-confirm.js';
import { InMemoryApprovedAlgoParentStore, type ApprovedAlgoParent, type RetainedAlgoSchedule } from './oms-start.js';
import { claimLiveAlgoParent } from './oms-claim.js';
import { acceptLiveAlgoParentPass, passLiveAlgoParent, rejectLiveAlgoParentPass } from './oms-pass.js';

const OP = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const EXPIRE_AT = '2026-08-25T18:00:00.000Z';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function live(
  over: Partial<ApprovedAlgoParent> &
    Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'> & {
      schedule?: RetainedAlgoSchedule;
    },
): ApprovedAlgoParent {
  return {
    status: 'approved',
    startedAt: null,
    ...over,
    schedule: over.schedule ?? retainedTwap(),
  };
}

function claimedStore(id = 'parent-twap'): InMemoryApprovedAlgoParentStore {
  const parentStore = new InMemoryApprovedAlgoParentStore();
  parentStore.seed(live({ parentClientOrderId: id, kind: 'twap' }));
  claimLiveAlgoParent({ parentClientOrderId: id, operatorId: OP, parentStore });
  return parentStore;
}

function books() {
  return {
    emsStore: new InMemoryEmsOrderStore(),
    fillConfirmStore: new InMemoryFillConfirmStore(),
  };
}

function execution(over: Partial<VenueExecution> = {}): VenueExecution {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    filledAmount: parseAmount('0.5'),
    averagePrice: parseAmount('100'),
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status: 'filled',
    executedAt: new Date('2026-08-25T00:00:00.000Z'),
    ...over,
  };
}

function seedFill(
  store: InMemoryEmsOrderStore,
  over: {
    clientOrderId?: string;
    parentClientOrderId?: string;
    state?: 'ACKNOWLEDGED' | 'REJECTED' | 'UNWIRED' | 'SUBMIT_UNKNOWN' | 'OUTCOME_UNKNOWN';
    execution?: VenueExecution | null;
  } = {},
) {
  store.record({
    clientOrderId: over.clientOrderId ?? 'child-1',
    parentClientOrderId: over.parentClientOrderId ?? 'parent-twap',
    executionGroupId: 'parent-twap',
    childOrderId: over.clientOrderId ?? 'child-1',
    legIndex: 0,
    venueId: 'street',
    symbol: 'BTC/USDT',
    side: 'buy',
    execution: over.execution === undefined ? execution() : over.execution,
    state: over.state ?? 'ACKNOWLEDGED',
    reconciliationKey: null,
  });
}

describe('passLiveAlgoParent', () => {
  it('target accept becomes owner; target reject stays with passer', () => {
    const acceptStore = claimedStore('parent-accept');
    const acceptBooks = books();
    passLiveAlgoParent({
      parentClientOrderId: 'parent-accept',
      operatorId: OP,
      targetOperatorId: OTHER,
      expireAt: EXPIRE_AT,
      parentStore: acceptStore,
      ...acceptBooks,
    });
    expect(
      acceptLiveAlgoParentPass({
        parentClientOrderId: 'parent-accept',
        operatorId: OTHER,
        parentStore: acceptStore,
        ...acceptBooks,
      }),
    ).toMatchObject({
      ok: true,
      accepted: true,
      executionOwner: OTHER,
      pendingPassTo: null,
    });
    expect(acceptStore.get('parent-accept')).toMatchObject({
      executionOwner: OTHER,
      pendingPassTo: null,
    });
    expect(claimLiveAlgoParent({ parentClientOrderId: 'parent-accept', operatorId: OP, parentStore: acceptStore })).toMatchObject({
      ok: false,
      reason: 'already_claimed',
    });

    const rejectStore = claimedStore('parent-reject');
    passLiveAlgoParent({
      parentClientOrderId: 'parent-reject',
      operatorId: OP,
      targetOperatorId: OTHER,
      expireAt: EXPIRE_AT,
      parentStore: rejectStore,
      ...books(),
    });
    expect(
      rejectLiveAlgoParentPass({
        parentClientOrderId: 'parent-reject',
        operatorId: OTHER,
        parentStore: rejectStore,
      }),
    ).toMatchObject({
      ok: true,
      rejected: true,
      executionOwner: OP,
      pendingPassTo: null,
    });
    expect(rejectStore.get('parent-reject')).toMatchObject({
      executionOwner: OP,
      pendingPassTo: null,
    });
  });

  it('fill after a clean offer refuses accept — owner stays, pending target stays', () => {
    const parentStore = claimedStore();
    const emsStore = new InMemoryEmsOrderStore();
    const fillConfirmStore = new InMemoryFillConfirmStore();
    expect(
      passLiveAlgoParent({
        parentClientOrderId: 'parent-twap',
        operatorId: OP,
        targetOperatorId: OTHER,
        expireAt: EXPIRE_AT,
        parentStore,
        emsStore,
        fillConfirmStore,
      }),
    ).toMatchObject({
      ok: true,
      passed: true,
      executionOwner: OP,
      pendingPassTo: OTHER,
      pendingPassExpireAt: EXPIRE_AT,
    });
    seedFill(emsStore, { clientOrderId: 'child-late' });
    expect(
      acceptLiveAlgoParentPass({
        parentClientOrderId: 'parent-twap',
        operatorId: OTHER,
        parentStore,
        emsStore,
        fillConfirmStore,
      }),
    ).toMatchObject({
      ok: false,
      reason: 'unconfirmed_fills',
      detail: 'parent parent-twap has unconfirmed EMS child fills — confirm them before accept',
    });
    expect(parentStore.get('parent-twap')).toMatchObject({
      executionOwner: OP,
      pendingPassTo: OTHER,
      pendingPassExpireAt: EXPIRE_AT,
    });
    expect(fillConfirmStore.get('child-late')).toBeNull();
  });
});
