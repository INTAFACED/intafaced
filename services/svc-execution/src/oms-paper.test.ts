import { describe, expect, it } from 'vitest';
import {
  InMemoryApprovedAlgoParentStore,
  type ApprovedAlgoParent,
  type ApprovedAlgoParentStore,
  type RetainedAlgoSchedule,
} from './oms-start.js';
import { paperRunAlgoParent } from './oms-paper.js';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function retainedVwap(): RetainedAlgoSchedule {
  return { durationMs: 120_000, sliceIntervalMs: 15_000, slicesPlanned: 8, participationBps: null };
}

function retainedPov(): RetainedAlgoSchedule {
  return { durationMs: 90_000, sliceIntervalMs: 5_000, slicesPlanned: 18, participationBps: 150 };
}

function approved(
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

describe('paperRunAlgoParent', () => {
  it('unsupported_kind is refused', () => {
    const parentStore: ApprovedAlgoParentStore = {
      get: () =>
        ({
          parentClientOrderId: 'parent-ice',
          kind: 'iceberg',
          status: 'approved',
          schedule: retainedTwap(),
          startedAt: null,
        }) as unknown as ApprovedAlgoParent,
      approve: (parent) => parent,
      start: () => null,
      stop: () => null,
      undeploy: () => null,
      expire: () => null,
      paper: () => null,
    };
    expect(
      paperRunAlgoParent({
        parentClientOrderId: 'parent-ice',
        parentStore,
        paper: { enabled: true },
      }),
    ).toMatchObject({ ok: false, reason: 'unsupported_kind' });
  });

  it('blank remaining is not a leftover and papers with residual null', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(
      approved({
        parentClientOrderId: 'parent-blank',
        kind: 'twap',
        residual: { remaining: '   ' },
      }),
    );
    parentStore.seed(
      approved({
        parentClientOrderId: 'parent-empty',
        kind: 'vwap',
        residual: { remaining: '' },
      }),
    );
    const blank = paperRunAlgoParent({
      parentClientOrderId: 'parent-blank',
      parentStore,
      paper: { enabled: true },
    });
    const empty = paperRunAlgoParent({
      parentClientOrderId: 'parent-empty',
      parentStore,
      paper: { enabled: true },
    });
    expect(blank).toMatchObject({ ok: true, paper: true, status: 'paper', children: [], residual: null });
    expect(empty).toMatchObject({ ok: true, paper: true, status: 'paper', children: [], residual: null });
    expect(parentStore.get('parent-blank')?.status).toBe('paper');
    expect(parentStore.get('parent-empty')?.status).toBe('paper');
  });

  it('refuses a retained remaining that is not a ledger amount with missing_residual', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(
      approved({
        parentClientOrderId: 'parent-bad',
        kind: 'twap',
        residual: { remaining: 'not-a-number' },
      }),
    );
    const out = paperRunAlgoParent({
      parentClientOrderId: 'parent-bad',
      parentStore,
      paper: { enabled: true },
    });
    expect(out).toMatchObject({ ok: false, reason: 'missing_residual' });
    expect(parentStore.get('parent-bad')?.status).toBe('approved');
    expect(parentStore.get('parent-bad')?.residual).toEqual({ remaining: 'not-a-number' });
  });
});
