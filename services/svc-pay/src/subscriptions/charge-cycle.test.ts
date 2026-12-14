import { describe, expect, it } from 'vitest';
import { planChargeCycle, type CycleFrame, type LastCycle } from './charge-cycle.js';

const utc = (y: number, m: number, d: number, h = 0) => new Date(Date.UTC(y, m - 1, d, h, 0, 0, 0));

function frame(overrides: Partial<CycleFrame> = {}): CycleFrame {
  return {
    cadence: 'monthly',
    mandateStartsAt: utc(2026, 1, 1),
    mandateEndsAt: null,
    anchorAt: null,
    anchorOccurrence: 0,
    ...overrides,
  };
}

function rejected(occurrence: number, attemptCount = 1, exhausted = false, rejectionCode?: string | null): LastCycle {
  return {
    occurrence,
    status: 'rejected',
    attemptCount,
    exhausted,
    lastAttemptAt: null,
    ...(rejectionCode === undefined ? {} : { rejectionCode }),
  };
}

describe('an unsettled period blocks the next one (funding ADR §Funding)', () => {
  it('a hard decline stops retrying at once and stalls the period in arrears', () => {
    for (const code of [
      'card.closed_account',
      'card.account_closed',
      'card.do_not_honor',
      'card.declined',
      'card.stolen',
      'card.lost',
      'card.expired',
      'card.invalid',
      'card.fraud',
      'card.revoked',
      'card.test_unlisted_reason',
      'pay.rail_declined',
    ]) {
      const plan = planChargeCycle({ frame: frame(), last: rejected(1, 1, false, code), now: utc(2026, 6, 1) });
      expect(plan, code).toMatchObject({ kind: 'blocked', occurrence: 1, reason: 'arrears' });
    }
  });

  it('a hard decline blocks immediately without waiting for a retry slot', () => {
    const f = frame({ cadence: 'daily' });
    const plan = planChargeCycle({ frame: f, last: rejected(0, 1, false, 'card.do_not_honor'), now: utc(2026, 1, 1, 1) });
    expect(plan).toMatchObject({ kind: 'blocked', occurrence: 0, reason: 'arrears' });
  });

  it('a soft decline still retries up to MAX_ATTEMPTS_PER_CYCLE', () => {
    for (const code of [
      'card.insufficient_funds',
      'card.try_again_later',
      'card.issuer_unavailable',
      'acquirer.unavailable',
      'pay.rail_failed',
      'rail.timeout',
    ]) {
      const plan = planChargeCycle({ frame: frame(), last: rejected(1, 1, false, code), now: utc(2026, 6, 1) });
      expect(plan, code).toMatchObject({ kind: 'retry', occurrence: 1, attempt: 2 });
    }
  });
});
