import { describe, expect, it } from 'vitest';
import { InMemoryApprovedAlgoParentStore, type RetainedAlgoSchedule } from './oms-start.js';
import { approveAlgoParent } from './oms-approve.js';

const MATCHING_OPEN = { venueHalted: false } as const;

const OP = '33333333-3333-4333-8333-333333333333';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function retainedVwap(): RetainedAlgoSchedule {
  return { durationMs: 120_000, sliceIntervalMs: 15_000, slicesPlanned: 8, participationBps: null };
}

function retainedPov(): RetainedAlgoSchedule {
  return { durationMs: 90_000, sliceIntervalMs: 5_000, slicesPlanned: 18, participationBps: 150 };
}

describe('approveAlgoParent', () => {
  it('refuses a non-finite schedule and a negative POV rate — never stores or invents one', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    const jobs = { enabled: true } as const;
    const cases: Array<{ id: string; kind: 'twap' | 'vwap' | 'pov'; schedule: RetainedAlgoSchedule }> = [
      { id: 'p-nan', kind: 'twap', schedule: { ...retainedTwap(), slicesPlanned: Number.NaN } },
      { id: 'p-inf-slices', kind: 'twap', schedule: { ...retainedTwap(), slicesPlanned: Number.POSITIVE_INFINITY } },
      { id: 'p-frac', kind: 'twap', schedule: { ...retainedTwap(), slicesPlanned: 1.5 } },
      { id: 'p-inf-dur', kind: 'twap', schedule: { ...retainedTwap(), durationMs: Number.POSITIVE_INFINITY } },
      { id: 'p-inf-int', kind: 'vwap', schedule: { ...retainedVwap(), sliceIntervalMs: Number.POSITIVE_INFINITY } },
      { id: 'p-neg-bps', kind: 'pov', schedule: { ...retainedPov(), participationBps: -1 } },
    ];
    for (const row of cases) {
      expect(
        approveAlgoParent({
          parentClientOrderId: row.id,
          kind: row.kind,
          schedule: row.schedule,
          operatorId: OP,
          parentStore,
          jobs,
          matchingVenueHalt: MATCHING_OPEN,
        }),
      ).toMatchObject({ ok: false, reason: 'missing_schedule' });
      expect(parentStore.get(row.id)).toBeNull();
    }

    const kept = { ...retainedPov(), participationBps: 0 };
    expect(
      approveAlgoParent({
        parentClientOrderId: 'p-zero-bps',
        kind: 'pov',
        schedule: kept,
        operatorId: OP,
        parentStore,
        jobs,
        matchingVenueHalt: MATCHING_OPEN,
      }),
    ).toMatchObject({ ok: true, schedule: kept });
    expect(parentStore.get('p-zero-bps')?.schedule).toEqual(kept);
  });
});
