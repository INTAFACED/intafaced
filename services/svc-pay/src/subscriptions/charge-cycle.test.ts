import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { PayError } from '../payment-service.js';
import {
  MAX_ATTEMPTS_PER_CYCLE,
  assertKeyedByPeriod,
  assertWithinMandateCeiling,
  assertWithinMandateWindow,
  chargeIdempotencyKey,
  invoiceExpiredAt,
  lastAuthorisedOccurrence,
  mandateChargeCeiling,
  occurrenceDueAt,
  planChargeCycle,
  projectReAnchor,
  resolveSubscriptionFeeBps,
  retryDueAt,
  type CycleFrame,
  type LastCycle,
} from './charge-cycle.js';
import { planDue } from './schedule.js';

const SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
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

function settled(occurrence: number): LastCycle {
  return { occurrence, status: 'settled', attemptCount: 1, exhausted: false, lastAttemptAt: null };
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

describe('the business idempotency key is the PERIOD', () => {
  it('is (subscription, occurrence) and nothing else', () => {
    expect(chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 0 })).toBe(`pay.subscription:${SUB}:0`);
    expect(chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 7 })).toBe(`pay.subscription:${SUB}:7`);
  });

  it('is byte-identical across attempts — the clock cannot get into it', () => {
    const first = chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 3 });
    const later = chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 3 });
    expect(later).toBe(first);
    expect(() => assertKeyedByPeriod(first, SUB)).not.toThrow();
  });

  it('DIFFERENT periods get different keys — dedupe must not swallow next month', () => {
    const january = chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 0 });
    const february = chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 1 });
    expect(new Set([january, february]).size).toBe(2);
  });

  it('REFUSES the shapes that made a retry charge twice', () => {
    const perAttempt = `pay.subscription:${SUB}:3:0f5c9a1e-2b7d-4a3c-9e1f-8d6b4c2a0e77`;
    expect(() => assertKeyedByPeriod(perAttempt, SUB)).toThrow(PayError);
    expect(() => assertKeyedByPeriod(`pay.subscription:${SUB}:3:2026-08-09T12:30:00.000Z`, SUB)).toThrow(/clock reading|ISO/i);
    expect(() => assertKeyedByPeriod(`pay.subscription:${SUB}:3:1786000000000`, SUB)).toThrow(/clock reading/i);
  });

  it('does not mistake the subscription id itself for a per-attempt token', () => {
    expect(() => assertKeyedByPeriod(chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 1 }), SUB)).not.toThrow();
  });

  it('refuses to key a period that is not a period', () => {
    expect(() => chargeIdempotencyKey({ subscriptionId: SUB, occurrence: -1 })).toThrow(PayError);
    expect(() => chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 1.5 })).toThrow(PayError);
    expect(() => chargeIdempotencyKey({ subscriptionId: '  ', occurrence: 0 })).toThrow(PayError);
  });
});

describe('a paused or stalled schedule does not compress (TWAP ADR)', () => {
  it('planDue would fire FOUR months at once; planChargeCycle fires ONE', () => {
    const old = planDue({
      startsAt: utc(2026, 1, 1),
      cadence: 'monthly',
      endsAt: null,
      lastFired: 0,
      now: utc(2026, 5, 1),
    });
    expect(old.occurrences.length).toBeGreaterThan(1);
    expect(old.occurrences).toEqual([1, 2, 3, 4]);

    const plan = planChargeCycle({ frame: frame(), last: settled(0), now: utc(2026, 5, 1) });
    expect(plan.kind).toBe('charge');
    if (plan.kind !== 'charge') throw new Error('unreachable');
    expect(plan.occurrence).toBe(1);
    expect(plan.lateIntervals).toBeGreaterThanOrEqual(3);
  });

  it('never returns more than one action, however long the gap', () => {
    for (const gapYears of [1, 2, 5, 20]) {
      const plan = planChargeCycle({ frame: frame(), last: settled(0), now: utc(2026 + gapYears, 5, 1) });
      expect(plan.kind).toBe('charge');
      if (plan.kind !== 'charge') throw new Error('unreachable');
      expect(plan.occurrence).toBe(1);
      expect(plan.reAnchor).not.toBeNull();
    }
  });

  it('re-anchors so the next period is a full interval after the resume instant', () => {
    const resumeAt = utc(2026, 5, 1);
    const plan = planChargeCycle({ frame: frame(), last: settled(0), now: resumeAt });
    if (plan.kind !== 'charge') throw new Error('expected a charge');
    expect(plan.reAnchor).toEqual({ at: resumeAt, occurrence: 1 });
    expect(plan.nextRunAt.toISOString()).toBe(utc(2026, 6, 1).toISOString());
    expect(plan.nextRunAt.getTime()).toBeGreaterThan(resumeAt.getTime());
  });

  it('a resumed frame then runs one period per interval, not back-to-back', () => {
    const resumed = frame({ anchorAt: utc(2026, 5, 1), anchorOccurrence: 1 });

    const idle = planChargeCycle({ frame: resumed, last: settled(1), now: utc(2026, 5, 1) });
    expect(idle.kind).toBe('idle');
    expect(idle.nextRunAt.toISOString()).toBe(utc(2026, 6, 1).toISOString());

    expect(planChargeCycle({ frame: resumed, last: settled(1), now: utc(2026, 5, 15) }).kind).toBe('idle');

    const due = planChargeCycle({ frame: resumed, last: settled(1), now: utc(2026, 6, 1) });
    if (due.kind !== 'charge') throw new Error('expected a charge');
    expect(due.occurrence).toBe(2);
    expect(due.lateIntervals).toBe(0);
    expect(due.reAnchor).toBeNull();
  });

  it('an on-time charge does NOT move the frame', () => {
    const plan = planChargeCycle({ frame: frame(), last: settled(0), now: utc(2026, 2, 1) });
    if (plan.kind !== 'charge') throw new Error('expected a charge');
    expect(plan.reAnchor).toBeNull();
    expect(plan.lateIntervals).toBe(0);
    expect(plan.periodStart.toISOString()).toBe(utc(2026, 2, 1).toISOString());
  });

  it('is idle before the mandate starts, and says when to look again', () => {
    const plan = planChargeCycle({ frame: frame(), last: null, now: utc(2025, 12, 1) });
    expect(plan.kind).toBe('idle');
    expect(plan.nextRunAt.toISOString()).toBe(utc(2026, 1, 1).toISOString());
  });
});

describe('an unsettled period blocks the next one (funding ADR §Funding)', () => {
  it('does not let the next period fall due while one is unsettled', () => {
    const plan = planChargeCycle({ frame: frame(), last: rejected(1), now: utc(2026, 6, 1) });
    expect(plan.kind).toBe('retry');
    if (plan.kind !== 'retry') throw new Error('unreachable');
    expect(plan.occurrence).toBe(1);
  });

  it('retries the same period under the same key, up to the bound', () => {
    const first = planChargeCycle({ frame: frame(), last: rejected(1, 1), now: utc(2026, 6, 1) });
    const second = planChargeCycle({ frame: frame(), last: rejected(1, 2), now: utc(2026, 6, 1) });
    expect(first.kind).toBe('retry');
    expect(second.kind).toBe('retry');
    if (first.kind !== 'retry' || second.kind !== 'retry') throw new Error('unreachable');
    expect(first.occurrence).toBe(second.occurrence);
    expect(chargeIdempotencyKey({ subscriptionId: SUB, occurrence: first.occurrence })).toBe(
      chargeIdempotencyKey({ subscriptionId: SUB, occurrence: second.occurrence }),
    );
    expect(second.attempt).toBe(3);
  });

  it('STALLS in arrears once the attempts are spent — it never rolls forward', () => {
    const plan = planChargeCycle({ frame: frame(), last: rejected(1, MAX_ATTEMPTS_PER_CYCLE), now: utc(2026, 6, 1) });
    expect(plan).toMatchObject({ kind: 'blocked', occurrence: 1, reason: 'arrears' });
  });

  it('an exhausted period stays blocked even below the attempt bound', () => {
    const plan = planChargeCycle({ frame: frame(), last: rejected(1, 1, true), now: utc(2026, 6, 1) });
    expect(plan).toMatchObject({ kind: 'blocked', reason: 'arrears' });
  });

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

  it('an invoice awaiting payment blocks the next period too', () => {
    const awaiting: LastCycle = { occurrence: 1, status: 'invoiced', attemptCount: 1, exhausted: false, lastAttemptAt: null };
    const plan = planChargeCycle({ frame: frame(), last: awaiting, now: utc(2026, 6, 1) });
    expect(plan.kind).not.toBe('charge');
    expect(plan.kind === 'retry' ? plan.occurrence : null).toBe(1);
  });

  it('an unpaid invoice expires after one full interval, not never', () => {
    const f = frame();
    expect(invoiceExpiredAt(f, 0).toISOString()).toBe(utc(2026, 2, 1).toISOString());
    expect(invoiceExpiredAt(f, 1).toISOString()).toBe(utc(2026, 3, 1).toISOString());
  });

  it('retry slots stay inside the period they belong to', () => {
    const f = frame({ cadence: 'daily', mandateStartsAt: utc(2026, 1, 1) });
    const period = occurrenceDueAt(f, 0);
    const nextPeriod = occurrenceDueAt(f, 1);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_CYCLE; attempt++) {
      const slot = retryDueAt(f, 0, attempt);
      expect(slot.getTime()).toBeGreaterThan(period.getTime());
      expect(slot.getTime()).toBeLessThan(nextPeriod.getTime());
    }
  });

  it('waits for the retry slot rather than hammering every pass', () => {
    const f = frame({ cadence: 'daily' });
    const plan = planChargeCycle({ frame: f, last: rejected(0, 1), now: utc(2026, 1, 1, 1) });
    expect(plan.kind).toBe('idle');
    expect(plan.nextRunAt.toISOString()).toBe(retryDueAt(f, 0, 1).toISOString());
  });
});

describe('never charge more than the mandate authorises', () => {
  it('a null ceiling means the amount IS the bound — not unbounded', () => {
    expect(mandateChargeCeiling({ amount: amt('10'), ceiling: null })).toBe(amt('10'));
    expect(mandateChargeCeiling({ amount: amt('10'), ceiling: amt('25') })).toBe(amt('25'));
  });

  it('REFUSES a charge above the ceiling by code', () => {
    const mandate = { amount: amt('10'), ceiling: amt('25') };
    expect(() => assertWithinMandateCeiling(mandate, amt('25'))).not.toThrow();
    try {
      assertWithinMandateCeiling(mandate, amt('25.000000000000000001'));
      throw new Error('should have refused');
    } catch (err) {
      expect(err).toBeInstanceOf(PayError);
      expect((err as PayError).code).toBe('pay.subscription_exceeds_mandate');
    }
  });

  it('REFUSES a charge above a ceiling-less mandate amount', () => {
    try {
      assertWithinMandateCeiling({ amount: amt('10'), ceiling: null }, amt('11'));
      throw new Error('should have refused');
    } catch (err) {
      expect((err as PayError).code).toBe('pay.subscription_exceeds_mandate');
    }
  });

  it('refuses a zero or negative charge — that is not a charge', () => {
    expect(() => assertWithinMandateCeiling({ amount: amt('10'), ceiling: null }, amt('0'))).toThrow(/not a charge/);
    expect(() => assertWithinMandateCeiling({ amount: amt('10'), ceiling: null }, amt('0'))).toThrow(PayError);
  });

  it('the WINDOW is consent too — refuses before startsAt and at/after endsAt', () => {
    const mandate = { startsAt: utc(2026, 1, 1), endsAt: utc(2026, 7, 1) };
    expect(() => assertWithinMandateWindow(mandate, utc(2026, 1, 1))).not.toThrow();
    expect(() => assertWithinMandateWindow(mandate, utc(2026, 6, 30))).not.toThrow();
    expect(() => assertWithinMandateWindow(mandate, utc(2025, 12, 31))).toThrow(/pay\.subscription_exceeds_mandate|before/);
    expect(() => assertWithinMandateWindow(mandate, utc(2026, 7, 1))).toThrow(PayError);
  });

  it('an open-ended mandate has no time ceiling', () => {
    expect(() => assertWithinMandateWindow({ startsAt: utc(2026, 1, 1), endsAt: null }, utc(2099, 1, 1))).not.toThrow();
  });

  it('refuses an Invalid Date bound — NaN is not inside the window', () => {
    const startsAt = utc(2026, 1, 1);
    const endsAt = utc(2026, 7, 1);
    const at = utc(2026, 3, 1);
    const invalid = new Date(NaN);

    for (const call of [
      () => assertWithinMandateWindow({ startsAt: invalid, endsAt }, at),
      () => assertWithinMandateWindow({ startsAt, endsAt: invalid }, at),
      () => assertWithinMandateWindow({ startsAt, endsAt }, invalid),
    ]) {
      try {
        call();
        throw new Error('should have refused');
      } catch (err) {
        expect(err).toBeInstanceOf(PayError);
        expect((err as PayError).code).toBe('pay.subscription_exceeds_mandate');
      }
    }
    expect(() => assertWithinMandateWindow({ startsAt, endsAt }, at)).not.toThrow();
    expect(() => assertWithinMandateWindow({ startsAt, endsAt: null }, at)).not.toThrow();
  });
});

describe('an unset fee is refuse-closed, not a zero', () => {
  it('REFUSES when neither the merchant nor the platform published a rate', () => {
    try {
      resolveSubscriptionFeeBps({});
      throw new Error('should have refused');
    } catch (err) {
      expect(err).toBeInstanceOf(PayError);
      expect((err as PayError).code).toBe('pay.subscription_fee_unpublished');
    }
  });

  it('does not treat an unset rate as zero', () => {
    expect(() => resolveSubscriptionFeeBps({})).toThrow(PayError);
    expect(() => resolveSubscriptionFeeBps({ defaultFeeBps: null })).toThrow(PayError);
    expect(resolveSubscriptionFeeBps({ merchantFeeBps: 0 })).toBe(0);
    expect(resolveSubscriptionFeeBps({ defaultFeeBps: 0 })).toBe(0);
  });

  it('prefers the merchant’s own published rate over the platform default', () => {
    expect(resolveSubscriptionFeeBps({ merchantFeeBps: 150, defaultFeeBps: 250 })).toBe(150);
    expect(resolveSubscriptionFeeBps({ defaultFeeBps: 250 })).toBe(250);
  });

  it('refuses a nonsense rate rather than clamping it', () => {
    expect(() => resolveSubscriptionFeeBps({ merchantFeeBps: 10_001 })).toThrow(PayError);
    expect(() => resolveSubscriptionFeeBps({ merchantFeeBps: -1 })).toThrow(PayError);
    expect(() => resolveSubscriptionFeeBps({ merchantFeeBps: 12.5 })).toThrow(PayError);
  });
});

describe('re-spacing stops at the mandate window', () => {
  const bounded = frame({ mandateStartsAt: utc(2026, 1, 1), mandateEndsAt: utc(2026, 7, 1) });

  it('counts the periods the window authorises', () => {
    expect(lastAuthorisedOccurrence(bounded)).toBe(5);
    expect(lastAuthorisedOccurrence(frame())).toBeNull();
  });

  it('projects the new end so a resume can report it', () => {
    const p = projectReAnchor(bounded, { at: utc(2026, 3, 1), nextOccurrence: 2 });
    expect(p.remaining).toBe(4);
    expect(p.projectedEnd?.toISOString()).toBe(utc(2026, 7, 1).toISOString());
    expect(p.fits).toBe(true);
  });

  it('does NOT fit when re-spacing would run past endsAt', () => {
    const p = projectReAnchor(bounded, { at: utc(2026, 5, 1), nextOccurrence: 2 });
    expect(p.fits).toBe(false);
    expect(p.projectedEnd!.getTime()).toBeGreaterThan(utc(2026, 7, 1).getTime());
  });

  it('blocks with window_exhausted instead of compressing or dropping', () => {
    const plan = planChargeCycle({ frame: bounded, last: settled(1), now: utc(2026, 5, 1) });
    expect(plan).toMatchObject({ kind: 'blocked', reason: 'window_exhausted' });
  });

  it('an open-ended mandate re-spaces freely', () => {
    const p = projectReAnchor(frame(), { at: utc(2099, 1, 1), nextOccurrence: 4 });
    expect(p.fits).toBe(true);
    expect(p.projectedEnd).toBeNull();
  });

  it('completes once the window is spent, rather than charging past it', () => {
    const plan = planChargeCycle({ frame: bounded, last: settled(5), now: utc(2026, 8, 1) });
    expect(plan.kind).toBe('completed');
  });
});

describe('occurrence due times in a moved frame', () => {
  it('numbering continues across a re-anchor — which is what keeps keys stable', () => {
    const moved = frame({ anchorAt: utc(2026, 5, 10), anchorOccurrence: 3 });
    expect(occurrenceDueAt(moved, 3).toISOString()).toBe(utc(2026, 5, 10).toISOString());
    expect(occurrenceDueAt(moved, 4).toISOString()).toBe(utc(2026, 6, 10).toISOString());
    expect(chargeIdempotencyKey({ subscriptionId: SUB, occurrence: 3 })).toBe(`pay.subscription:${SUB}:3`);
  });

  it('answers history from the mandate frame, not the moved one', () => {
    const moved = frame({ anchorAt: utc(2026, 5, 10), anchorOccurrence: 3 });
    expect(occurrenceDueAt(moved, 0).toISOString()).toBe(utc(2026, 1, 1).toISOString());
  });

  it('a null anchor means the mandate’s own start', () => {
    expect(occurrenceDueAt(frame(), 0).toISOString()).toBe(utc(2026, 1, 1).toISOString());
    expect(occurrenceDueAt(frame(), 2).toISOString()).toBe(utc(2026, 3, 1).toISOString());
  });
});
