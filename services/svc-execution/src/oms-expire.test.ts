import { describe, expect, it } from 'vitest';
import {
  InMemoryApprovedAlgoParentStore,
  type ApprovedAlgoParent,
  type ApprovedAlgoParentStore,
  type RetainedAlgoSchedule,
} from './oms-start.js';
import { expireAlgoParent } from './oms-expire.js';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function retainedVwap(): RetainedAlgoSchedule {
  return { durationMs: 120_000, sliceIntervalMs: 15_000, slicesPlanned: 8, participationBps: null };
}

function retainedPov(): RetainedAlgoSchedule {
  return { durationMs: 90_000, sliceIntervalMs: 5_000, slicesPlanned: 18, participationBps: 150 };
}

function live(
  over: Partial<ApprovedAlgoParent> &
    Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'> & {
      schedule?: RetainedAlgoSchedule;
    },
): ApprovedAlgoParent {
  const schedule = over.schedule ?? (over.kind === 'pov' ? retainedPov() : over.kind === 'vwap' ? retainedVwap() : retainedTwap());
  return {
    status: 'approved',
    startedAt: null,
    ...over,
    schedule,
  };
}

describe('expireAlgoParent', () => {
  it('unsupported_kind is refused', () => {
    const parentStore: ApprovedAlgoParentStore = {
      get: () =>
        ({
          parentClientOrderId: 'parent-ice',
          kind: 'iceberg',
          status: 'approved',
          schedule: { ...retainedTwap(), expireAt: '2026-08-25T18:00:00.000Z' },
          startedAt: null,
        }) as unknown as ApprovedAlgoParent,
      approve: (parent) => parent,
      start: () => null,
      stop: () => null,
      undeploy: () => null,
      expire: () => null,
    };
    expect(expireAlgoParent({ parentClientOrderId: 'parent-ice', parentStore })).toMatchObject({
      ok: false,
      reason: 'unsupported_kind',
    });
  });

  it('refuses a paper parent with a parseable expireAt and does not mark it expired', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    const expireAt = '2026-08-25T18:00:00.000Z';
    parentStore.seed(
      live({
        parentClientOrderId: 'parent-paper',
        kind: 'twap',
        status: 'paper',
        schedule: { ...retainedTwap(), expireAt },
      }),
    );
    let expireCalls = 0;
    const watched: ApprovedAlgoParentStore = {
      get: (id) => parentStore.get(id),
      approve: (parent) => parentStore.approve(parent),
      start: (id, startedAt, operatorId) => parentStore.start(id, startedAt, operatorId),
      stop: (id) => parentStore.stop(id),
      undeploy: (id) => parentStore.undeploy(id),
      expire: (id) => {
        expireCalls += 1;
        return parentStore.expire(id);
      },
    };

    expect(expireAlgoParent({ parentClientOrderId: 'parent-paper', parentStore: watched })).toMatchObject({
      ok: false,
      reason: 'not_live',
    });
    expect(expireCalls).toBe(0);
    expect(parentStore.get('parent-paper')?.status).toBe('paper');
  });
});
