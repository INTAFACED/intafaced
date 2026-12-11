import type { Amount } from '@intafaced/ledger-client';
import { formatAmount } from '@intafaced/ledger-client';
import { PayError } from '../payment-service.js';
import { lastOccurrenceBefore, occurrenceStart, type Cadence } from './schedule.js';
import { MAX_FEE_BPS } from '../fee-bps-bound.js';

export const MAX_ATTEMPTS_PER_CYCLE = 3;

const STALL_REASONS = ['operator_pause', 'runner_outage', 'arrears', 'fee_unpublished', 'window_exhausted', 'due_pass_fault'] as const;
export type StallReason = (typeof STALL_REASONS)[number];

export type CycleStatus = 'pending' | 'invoiced' | 'settled' | 'rejected' | 'skipped';

export type FailureClass = 'soft' | 'hard';

export const SOFT_FAILURE_CODES = [
  'pay.rail_failed',
  'pay.rail_outcome_unknown',
  'pay.rail_pending',
  'pay.failed',
  'pay.subscription_driver_absent',
  'rail.failed',
  'rail.unavailable',
  'rail.down',
  'rail.timeout',
  'rail.health_stale',
  'rail.probe_failed',
  'rail.marked_down',
  'acquirer.unavailable',
  'chain.unavailable',
  'chain.broadcast_failed',
  'chain.insufficient_confirmations',
  'card.insufficient_funds',
  'insufficient_funds',
  'card.try_again_later',
  'card.issuer_unavailable',
  'card.network_error',
  'card.processing_error',
  'card.exceeds_withdrawal_limit',
  'card.velocity_limit',
  'card.temporary_hold',
  'card.soft_decline',
  'invoice.failed',
] as const;

export const HARD_DECLINE_CODES = [
  'card.do_not_honor',
  'do_not_honor',
  'card.closed_account',
  'card.account_closed',
  'account_closed',
  'card.declined',
  'card.stolen',
  'card.lost',
  'card.expired',
  'card.invalid',
  'card.invalid_number',
  'card.invalid_account',
  'card.fraud',
  'card.fraudulent',
  'card.suspected_fraud',
  'card.pickup',
  'card.restricted',
  'card.revoked',
  'card.revocation_of_authorization',
  'card.stop_payment',
  'card.transaction_not_permitted',
  'card.hard_decline',
  'pay.rail_declined',
  'pay.subscription_exceeds_mandate',
  'pay.subscription_invoice_unpaid',
  'pay.mandate_inactive',
  'pay.mandate_not_found',
  'pay.mandate_rail_absent',
  'pay.merchant_inactive',
  'pay.kyb_required',
  'authorize.invalid_amount',
  'bank.rejected',
] as const;

const SOFT_FAILURE_SET = new Set<string>(SOFT_FAILURE_CODES);
const HARD_DECLINE_SET = new Set<string>(HARD_DECLINE_CODES);

export function classifyFailureCode(code: string | null | undefined): FailureClass {
  if (code == null) return 'soft';
  const normalized = code.trim().toLowerCase();
  if (normalized === '') return 'soft';
  if (HARD_DECLINE_SET.has(normalized)) return 'hard';
  if (SOFT_FAILURE_SET.has(normalized)) return 'soft';
  if (normalized.startsWith('card.')) return 'hard';
  return 'soft';
}

export function isHardDecline(code: string | null | undefined): boolean {
  return classifyFailureCode(code) === 'hard';
}

export function chargeIdempotencyKey(input: { subscriptionId: string; occurrence: number }): string {
  if (!Number.isInteger(input.occurrence) || input.occurrence < 0) {
    throw new PayError(`Occurrence must be a non-negative integer, got ${input.occurrence}`, 'pay.subscription_invalid');
  }
  if (!input.subscriptionId.trim()) {
    throw new PayError('Subscription id is required to key a charge', 'pay.subscription_invalid');
  }
  return `pay.subscription:${input.subscriptionId}:${input.occurrence}`;
}

const PER_ATTEMPT_KEY_SHAPES: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: 'a UUID (one per attempt, not one per period)', pattern: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i },
  { name: 'an ISO-8601 timestamp (a clock reading)', pattern: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/ },
  { name: 'an epoch-millisecond clock reading', pattern: /\b1[6-9]\d{11}\b/ },
];

export function assertKeyedByPeriod(key: string, subscriptionId: string): void {
  const withoutSubject = key.split(subscriptionId).join('<sub>');
  for (const shape of PER_ATTEMPT_KEY_SHAPES) {
    if (shape.pattern.test(withoutSubject)) {
      throw new PayError(
        `Charge idempotency key "${key}" contains ${shape.name}. ` +
          `A subscription period is the business event — key it from (subscription, occurrence) or a retry charges twice.`,
        'pay.subscription_invalid',
      );
    }
  }
}

export function mandateChargeCeiling(mandate: { amount: Amount; ceiling: Amount | null }): Amount {
  return mandate.ceiling === null ? mandate.amount : mandate.ceiling;
}

export function assertWithinMandateCeiling(mandate: { amount: Amount; ceiling: Amount | null }, charge: Amount): void {
  if (charge <= 0n) {
    throw new PayError(`A charge of ${formatAmount(charge)} is not a charge`, 'pay.invalid_amount');
  }
  const ceiling = mandateChargeCeiling(mandate);
  if (charge > ceiling) {
    throw new PayError(
      `Charge ${formatAmount(charge)} exceeds the ${formatAmount(ceiling)} this mandate authorises`,
      'pay.subscription_exceeds_mandate',
    );
  }
}

export function assertWithinMandateWindow(mandate: { startsAt: Date; endsAt: Date | null }, at: Date): void {
  const startMs = mandate.startsAt.getTime();
  const atMs = at.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(atMs)) {
    throw new PayError('Mandate window is not a date — refusing the charge', 'pay.subscription_exceeds_mandate');
  }
  if (atMs < startMs) {
    throw new PayError(`Mandate does not authorise a charge before ${mandate.startsAt.toISOString()}`, 'pay.subscription_exceeds_mandate');
  }
  if (mandate.endsAt !== null) {
    const endMs = mandate.endsAt.getTime();
    if (!Number.isFinite(endMs)) {
      throw new PayError('Mandate window is not a date — refusing the charge', 'pay.subscription_exceeds_mandate');
    }
    if (atMs >= endMs) {
      throw new PayError(`Mandate authorisation ended at ${mandate.endsAt.toISOString()}`, 'pay.subscription_exceeds_mandate');
    }
  }
}

export function resolveSubscriptionFeeBps(input: { merchantFeeBps?: number | null; defaultFeeBps?: number | null }): number {
  const bps = input.merchantFeeBps ?? input.defaultFeeBps;
  if (bps == null) {
    throw new PayError(
      'This merchant has no published fee rate and no default is configured — refusing to open a subscription charge at an unknown price',
      'pay.subscription_fee_unpublished',
    );
  }
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_FEE_BPS) {
    throw new PayError(
      `Subscription fee must be an integer between 0 and ${MAX_FEE_BPS} bps, got ${bps}`,
      'pay.subscription_fee_unpublished',
    );
  }
  return bps;
}

export interface LastCycle {
  readonly occurrence: number;
  readonly status: CycleStatus;
  readonly attemptCount: number;
  readonly exhausted: boolean;
  readonly lastAttemptAt: Date | null;
  readonly rejectionCode?: string | null;
}

export interface CycleFrame {
  readonly cadence: Cadence;
  readonly mandateStartsAt: Date;
  readonly mandateEndsAt: Date | null;
  readonly anchorAt: Date | null;
  readonly anchorOccurrence: number;
}

export type CycleDisposition =
  | { readonly kind: 'idle'; readonly nextRunAt: Date }
  | {
      readonly kind: 'charge';
      readonly occurrence: number;
      readonly periodStart: Date;
      readonly nextRunAt: Date;
      readonly reAnchor: { readonly at: Date; readonly occurrence: number } | null;
      readonly lateIntervals: number;
    }
  | {
      readonly kind: 'retry';
      readonly occurrence: number;
      readonly periodStart: Date;
      readonly attempt: number;
      readonly nextRunAt: Date;
    }
  | {
      readonly kind: 'blocked';
      readonly occurrence: number;
      readonly reason: StallReason;
      readonly nextRunAt: Date;
    }
  | { readonly kind: 'completed'; readonly nextRunAt: Date };

function intervalMsAt(anchor: Date, cadence: Cadence, occurrence: number): number {
  return occurrenceStart(anchor, cadence, occurrence + 1).getTime() - occurrenceStart(anchor, cadence, occurrence).getTime();
}

function effectiveAnchor(frame: CycleFrame): { at: Date; occurrence: number } {
  return frame.anchorAt === null
    ? { at: frame.mandateStartsAt, occurrence: 0 }
    : { at: frame.anchorAt, occurrence: frame.anchorOccurrence };
}

export function occurrenceDueAt(frame: CycleFrame, occurrence: number): Date {
  const anchor = effectiveAnchor(frame);
  const offset = occurrence - anchor.occurrence;
  if (offset < 0) {
    return occurrenceStart(frame.mandateStartsAt, frame.cadence, occurrence);
  }
  return occurrenceStart(anchor.at, frame.cadence, offset);
}

export function lastAuthorisedOccurrence(frame: CycleFrame): number | null {
  return lastOccurrenceBefore(frame.mandateStartsAt, frame.cadence, frame.mandateEndsAt);
}

export function projectReAnchor(
  frame: CycleFrame,
  input: { at: Date; nextOccurrence: number },
): { fits: boolean; remaining: number; projectedEnd: Date | null; windowEnd: Date | null } {
  const authorised = lastAuthorisedOccurrence(frame);
  if (authorised === null) {
    return { fits: true, remaining: Number.POSITIVE_INFINITY, projectedEnd: null, windowEnd: null };
  }
  const remaining = authorised - input.nextOccurrence + 1;
  if (remaining <= 0) {
    return { fits: true, remaining: 0, projectedEnd: null, windowEnd: frame.mandateEndsAt };
  }
  const lastStart = occurrenceStart(input.at, frame.cadence, remaining - 1);
  const projectedEnd = new Date(lastStart.getTime() + intervalMsAt(input.at, frame.cadence, remaining - 1));
  const fits = frame.mandateEndsAt === null || projectedEnd.getTime() <= frame.mandateEndsAt.getTime();
  return { fits, remaining, projectedEnd, windowEnd: frame.mandateEndsAt };
}

export function retryDueAt(frame: CycleFrame, occurrence: number, attemptsSoFar: number): Date {
  const periodStart = occurrenceDueAt(frame, occurrence);
  const anchor = effectiveAnchor(frame);
  const interval = intervalMsAt(anchor.at, frame.cadence, Math.max(0, occurrence - anchor.occurrence));
  const slot = Math.floor(interval / (MAX_ATTEMPTS_PER_CYCLE + 1));
  return new Date(periodStart.getTime() + attemptsSoFar * slot);
}

export function planChargeCycle(input: { frame: CycleFrame; last: LastCycle | null; now: Date }): CycleDisposition {
  const { frame, last, now } = input;
  const authorised = lastAuthorisedOccurrence(frame);

  if (last !== null && last.status !== 'settled' && last.status !== 'skipped') {
    if (
      last.exhausted ||
      last.attemptCount >= MAX_ATTEMPTS_PER_CYCLE ||
      (last.status === 'rejected' && isHardDecline(last.rejectionCode))
    ) {
      return { kind: 'blocked', occurrence: last.occurrence, reason: 'arrears', nextRunAt: now };
    }
    const due = retryDueAt(frame, last.occurrence, last.attemptCount);
    if (now.getTime() < due.getTime()) {
      return { kind: 'idle', nextRunAt: due };
    }
    return {
      kind: 'retry',
      occurrence: last.occurrence,
      periodStart: occurrenceDueAt(frame, last.occurrence),
      attempt: last.attemptCount + 1,
      nextRunAt: retryDueAt(frame, last.occurrence, last.attemptCount + 1),
    };
  }

  const next = last === null ? 0 : last.occurrence + 1;

  if (authorised !== null && next > authorised) {
    return { kind: 'completed', nextRunAt: occurrenceDueAt(frame, authorised) };
  }

  const dueAt = occurrenceDueAt(frame, next);
  if (now.getTime() < dueAt.getTime()) {
    return { kind: 'idle', nextRunAt: dueAt };
  }

  const anchor = effectiveAnchor(frame);
  const interval = intervalMsAt(anchor.at, frame.cadence, Math.max(0, next - anchor.occurrence));
  const lateIntervals = Math.floor((now.getTime() - dueAt.getTime()) / interval);

  if (lateIntervals < 1) {
    return {
      kind: 'charge',
      occurrence: next,
      periodStart: dueAt,
      nextRunAt: occurrenceDueAt(frame, next + 1),
      reAnchor: null,
      lateIntervals,
    };
  }

  const projection = projectReAnchor(frame, { at: now, nextOccurrence: next });
  if (!projection.fits) {
    return { kind: 'blocked', occurrence: next, reason: 'window_exhausted', nextRunAt: now };
  }

  const reAnchored: CycleFrame = { ...frame, anchorAt: now, anchorOccurrence: next };
  return {
    kind: 'charge',
    occurrence: next,
    periodStart: now,
    nextRunAt: occurrenceDueAt(reAnchored, next + 1),
    reAnchor: { at: now, occurrence: next },
    lateIntervals,
  };
}

export function invoiceExpiredAt(frame: CycleFrame, occurrence: number): Date {
  const anchor = effectiveAnchor(frame);
  const interval = intervalMsAt(anchor.at, frame.cadence, Math.max(0, occurrence - anchor.occurrence));
  return new Date(occurrenceDueAt(frame, occurrence).getTime() + interval);
}
