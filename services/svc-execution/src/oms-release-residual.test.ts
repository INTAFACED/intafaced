import { describe, expect, it } from 'vitest';
import { type ApprovedAlgoParent, type ApprovedAlgoParentStore, type RetainedAlgoSchedule } from './oms-start.js';
import { releaseExpiredParentResidual } from './oms-release-residual.js';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function retainedVwap(): RetainedAlgoSchedule {
  return { durationMs: 120_000, sliceIntervalMs: 15_000, slicesPlanned: 8, participationBps: null };
}

function retainedPov(): RetainedAlgoSchedule {
  return { durationMs: 90_000, sliceIntervalMs: 5_000, slicesPlanned: 18, participationBps: 150 };
}

function nullReleaseStore(initial: ApprovedAlgoParent, after: ApprovedAlgoParent | null): ApprovedAlgoParentStore {
  let row: ApprovedAlgoParent | null = initial;
  return {
    get: () => row,
    approve: (parent) => parent,
    start: () => null,
    stop: () => null,
    undeploy: () => null,
    expire: () => null,
    releaseResidual: () => {
      row = after;
      return null;
    },
  };
}

function expired(
  over: Partial<ApprovedAlgoParent> &
    Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'> & {
      schedule?: RetainedAlgoSchedule;
    },
): ApprovedAlgoParent {
  const schedule = over.schedule ?? (over.kind === 'pov' ? retainedPov() : over.kind === 'vwap' ? retainedVwap() : retainedTwap());
  return {
    status: 'expired',
    startedAt: '2026-08-25T12:00:00.000Z',
    ...over,
    schedule,
  };
}

describe('releaseExpiredParentResidual', () => {
  it('an expired parent with leftover 1.25 is parent_store_unwired when releaseResidual is omitted', () => {
    const row = expired({
      parentClientOrderId: 'parent-twap',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const parentStore: ApprovedAlgoParentStore = {
      get: () => row,
      approve: (parent) => parent,
      start: () => null,
      stop: () => null,
      undeploy: () => null,
      expire: () => null,
    };
    const out = releaseExpiredParentResidual({ parentClientOrderId: 'parent-twap', parentStore });
    expect(out).toMatchObject({ ok: false, reason: 'parent_store_unwired' });
    if (out.ok) return;
    expect(out.detail).toContain('releaseResidual is required');
    expect(out.reason).not.toBe('missing_residual');
    expect(parentStore.get('parent-twap')?.status).toBe('expired');
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe('1.25');
  });

  it('an expired parent whose leftover still parses is release_rejected when the store returns null', () => {
    const row = expired({
      parentClientOrderId: 'parent-twap',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const parentStore: ApprovedAlgoParentStore = {
      get: () => row,
      approve: (parent) => parent,
      start: () => null,
      stop: () => null,
      undeploy: () => null,
      expire: () => null,
      releaseResidual: () => null,
    };
    const out = releaseExpiredParentResidual({ parentClientOrderId: 'parent-twap', parentStore });
    expect(out).toMatchObject({ ok: false, reason: 'release_rejected' });
    if (out.ok) return;
    expect(out.detail).toContain('the store did not release this parent');
    expect(out.detail).not.toMatch(/missing/i);
    expect(parentStore.get('parent-twap')?.status).toBe('expired');
    expect(parentStore.get('parent-twap')?.residual?.remaining).toBe('1.25');
  });

  it('a null releaseResidual is not_found when the second read finds no parent', () => {
    const row = expired({
      parentClientOrderId: 'parent-gone',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const out = releaseExpiredParentResidual({
      parentClientOrderId: 'parent-gone',
      parentStore: nullReleaseStore(row, null),
    });
    expect(out).toMatchObject({
      ok: false,
      reason: 'not_found',
      detail: 'no approved algo parent for parent-gone',
    });
  });

  it('a null releaseResidual is not_expired when the second read is no longer expired', () => {
    const row = expired({
      parentClientOrderId: 'parent-live',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const parentStore = nullReleaseStore(row, { ...row, status: 'running' });
    const out = releaseExpiredParentResidual({ parentClientOrderId: 'parent-live', parentStore });
    expect(out).toMatchObject({
      ok: false,
      reason: 'not_expired',
      detail: 'parent parent-live is running — releaseResidual needs an already expired parent',
    });
    expect(parentStore.get('parent-live')?.status).toBe('running');
    expect(parentStore.get('parent-live')?.residual?.remaining).toBe('1.25');
  });

  it('a null releaseResidual is already_released when the second read shows the leftover released', () => {
    const row = expired({
      parentClientOrderId: 'parent-done',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const parentStore = nullReleaseStore(row, {
      ...row,
      residual: { remaining: '1.25', released: true },
    });
    const out = releaseExpiredParentResidual({ parentClientOrderId: 'parent-done', parentStore });
    expect(out).toMatchObject({
      ok: false,
      reason: 'already_released',
      detail: 'parent parent-done residual is already released',
    });
    expect(parentStore.get('parent-done')?.residual?.remaining).toBe('1.25');
  });

  it('a null releaseResidual is missing_residual when the second read has no parseable leftover', () => {
    const blank = expired({
      parentClientOrderId: 'parent-blank',
      kind: 'twap',
      residual: { remaining: '1.25' },
    });
    const gone = expired({
      parentClientOrderId: 'parent-none',
      kind: 'pov',
      residual: { remaining: '1.25' },
    });
    const invalid = expired({
      parentClientOrderId: 'parent-bad',
      kind: 'vwap',
      residual: { remaining: '1.25' },
    });
    expect(
      releaseExpiredParentResidual({
        parentClientOrderId: 'parent-blank',
        parentStore: nullReleaseStore(blank, { ...blank, residual: { remaining: '   ' } }),
      }),
    ).toMatchObject({ ok: false, reason: 'missing_residual' });
    expect(
      releaseExpiredParentResidual({
        parentClientOrderId: 'parent-none',
        parentStore: nullReleaseStore(gone, { ...gone, residual: null }),
      }),
    ).toMatchObject({ ok: false, reason: 'missing_residual' });
    expect(
      releaseExpiredParentResidual({
        parentClientOrderId: 'parent-bad',
        parentStore: nullReleaseStore(invalid, { ...invalid, residual: { remaining: 'not-an-amount' } }),
      }),
    ).toMatchObject({ ok: false, reason: 'missing_residual' });
  });

  it('refuses a null, blank, or invalid leftover before releaseResidual is called', () => {
    const rows = [
      expired({ parentClientOrderId: 'parent-none', kind: 'twap' }),
      expired({ parentClientOrderId: 'parent-null', kind: 'twap', residual: null }),
      expired({ parentClientOrderId: 'parent-empty', kind: 'twap', residual: { remaining: '   ' } }),
      expired({ parentClientOrderId: 'parent-bad', kind: 'twap', residual: { remaining: 'not-an-amount' } }),
    ];
    let releaseCalls = 0;
    for (const row of rows) {
      const parentStore: ApprovedAlgoParentStore = {
        get: (id) => (id === row.parentClientOrderId ? row : null),
        approve: (parent) => parent,
        start: () => null,
        stop: () => null,
        undeploy: () => null,
        expire: () => null,
        releaseResidual: () => {
          releaseCalls += 1;
          return null;
        },
      };
      expect(releaseExpiredParentResidual({ parentClientOrderId: row.parentClientOrderId, parentStore })).toMatchObject({
        ok: false,
        reason: 'missing_residual',
      });
    }
    expect(releaseCalls).toBe(0);
  });

  it('unsupported_kind is refused', () => {
    const parentStore: ApprovedAlgoParentStore = {
      get: () =>
        ({
          parentClientOrderId: 'parent-ice',
          kind: 'iceberg',
          status: 'expired',
          schedule: retainedTwap(),
          startedAt: null,
          residual: { remaining: '1.25' },
        }) as unknown as ApprovedAlgoParent,
      approve: (parent) => parent,
      start: () => null,
      stop: () => null,
      undeploy: () => null,
      expire: () => null,
      releaseResidual: () => null,
    };
    expect(releaseExpiredParentResidual({ parentClientOrderId: 'parent-ice', parentStore })).toMatchObject({
      ok: false,
      reason: 'unsupported_kind',
    });
  });
});
