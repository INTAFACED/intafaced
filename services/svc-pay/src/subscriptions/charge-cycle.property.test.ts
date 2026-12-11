import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS_PER_CYCLE, planChargeCycle, type CycleFrame, type LastCycle } from './charge-cycle.js';

/**
 * A retry repeats the charge, so the planner may only repeat one the issuer could still accept.
 *
 * Whatever the cadence, the window, the period, the attempts spent or the hour, a period whose last attempt
 * was refused with a hard decline is never charged again: the plan is `blocked` in arrears on that same period.
 * A soft failure keeps its bounded retry, and a retry, when it comes, is the same period under the same key.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const START_MIN = Date.UTC(2025, 0, 1);
const START_MAX = Date.UTC(2027, 0, 1);

/** What an issuer or the pay rail answers when asking again cannot succeed. */
const HARD_DECLINES = [
  'card.do_not_honor',
  'card.closed_account',
  'card.declined',
  'card.stolen',
  'card.lost',
  'card.expired',
  'card.invalid',
  'card.fraud',
  'card.revoked',
  'card.stop_payment',
  'pay.rail_declined',
] as const;

/** Failures that may clear on their own: the rail was down or the money was short today. */
const SOFT_FAILURES = [
  'pay.rail_failed',
  'rail.timeout',
  'acquirer.unavailable',
  'card.insufficient_funds',
  'card.try_again_later',
] as const;

/** A rail or issuer may send the same code in another case or with stray spaces; it is the same refusal. */
const spelled = (code: string): fc.Arbitrary<string> => fc.constantFrom(code, code.toUpperCase(), ` ${code}`, `${code} `);

const frameArb: fc.Arbitrary<CycleFrame> = fc
  .record({
    cadence: fc.constantFrom('daily' as const, 'weekly' as const, 'monthly' as const),
    startMs: fc.integer({ min: START_MIN, max: START_MAX }),
    windowDays: fc.option(fc.integer({ min: 1, max: 1500 }), { nil: null }),
  })
  .map(({ cadence, startMs, windowDays }) => ({
    cadence,
    mandateStartsAt: new Date(startMs),
    mandateEndsAt: windowDays === null ? null : new Date(startMs + windowDays * DAY_MS),
    anchorAt: null,
    anchorOccurrence: 0,
  }));

/** A period whose last attempt was refused with `code`, with attempts still left under the bound. */
const rejectedArb = (codes: fc.Arbitrary<string>): fc.Arbitrary<{ last: LastCycle; code: string }> =>
  fc
    .record({
      occurrence: fc.integer({ min: 0, max: 36 }),
      attemptCount: fc.integer({ min: 1, max: MAX_ATTEMPTS_PER_CYCLE - 1 }),
      rejectionCode: codes,
    })
    .map(({ occurrence, attemptCount, rejectionCode }) => {
      const last = { occurrence, status: 'rejected' as const, attemptCount, exhausted: false, lastAttemptAt: null, rejectionCode };
      return { last, code: rejectionCode };
    });

/** Any hour from the mandate's start to four years on: before, inside and long after the retry slots. */
const nowArb = (frame: CycleFrame): fc.Arbitrary<Date> =>
  fc.integer({ min: 0, max: 4 * 366 * DAY_MS }).map((ms) => new Date(frame.mandateStartsAt.getTime() + ms));

const hardCode = fc.constantFrom(...HARD_DECLINES).chain(spelled);

describe('a retry never repeats a charge the issuer refused for good', () => {
  // Catches: a planner change that retries every rejection (or misreads an upper-case or padded hard-decline code as
  // soft), so a card the issuer refused for good is charged again, or a retry that moves to another period or past the
  // attempt bound; rejectionCode is any string to the types, and the example tests pin a few codes at fixed hours.
  it('a hard decline is never charged again; a soft failure keeps its bounded retry on the same period', () => {
    fc.assert(
      fc.property(
        frameArb.chain((frame) => fc.tuple(fc.constant(frame), rejectedArb(hardCode), nowArb(frame))),
        ([frame, { last, code }, now]) => {
          const plan = planChargeCycle({ frame, last, now });
          expect(plan, `${code} after ${last.attemptCount} attempt(s)`).toMatchObject({
            kind: 'blocked',
            occurrence: last.occurrence,
            reason: 'arrears',
          });
        },
      ),
      { includeErrorInReport: true },
    );
    fc.assert(
      fc.property(
        frameArb.chain((frame) => fc.tuple(fc.constant(frame), rejectedArb(fc.constantFrom(...SOFT_FAILURES)), nowArb(frame))),
        ([frame, { last }, now]) => {
          const plan = planChargeCycle({ frame, last, now });
          expect(['retry', 'idle']).toContain(plan.kind);
          if (plan.kind === 'retry') {
            expect(plan.occurrence).toBe(last.occurrence);
            expect(plan.attempt).toBe(last.attemptCount + 1);
            expect(plan.attempt).toBeLessThanOrEqual(MAX_ATTEMPTS_PER_CYCLE);
          }
        },
      ),
      { includeErrorInReport: true },
    );
  });
});
