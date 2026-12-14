import { parseActiveOrderCap } from './take-limits.js';

export interface ReminderPolicy {
  readonly waitSeconds: number | null;
  readonly max: number | null;
}

export function parseReminderPolicy(waitSeconds: number | null | undefined, max: number | null | undefined): ReminderPolicy {
  const wait = parseActiveOrderCap(waitSeconds);
  const count = parseActiveOrderCap(max);
  return wait === null || count === null ? { waitSeconds: null, max: null } : { waitSeconds: wait, max: count };
}

export interface ReminderState {
  readonly count: number;
  readonly lastAt: Date | null;
  readonly nextAt: Date | null;
  readonly max: number | null;
}

export function nextReminderAt(policy: ReminderPolicy, fiatSentAt: Date, lastAt: Date | null): Date | null {
  if (policy.waitSeconds === null) return null;
  return new Date((lastAt ?? fiatSentAt).getTime() + policy.waitSeconds * 1000);
}
