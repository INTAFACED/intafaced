/**
 * Notify L3 — digest cadence residual (TRK-ops.notifications).
 *
 * Product: users may batch non-critical out-of-app traffic into digests.
 * Critical never digests — always immediate when a target exists (same as mute law).
 *
 * No Class X gateway work. No invent of send timestamps as "delivered".
 */

import type { NotifySeverity } from './mute.js';
import { inQuietHours, quietReleaseUtc, type QuietWindow } from './quiet-hours.js';

export type DigestCadence = 'off' | 'hourly' | 'daily';

export type DigestPrefs = {
  readonly cadence: DigestCadence;
};

export const DEFAULT_DIGEST_PREFS: DigestPrefs = { cadence: 'off' };

export type DigestErrorCode = 'preference.invalid_cadence' | 'preference.critical_no_digest';

class DigestError extends Error {
  constructor(
    message: string,
    readonly code: DigestErrorCode,
  ) {
    super(message);
    this.name = 'DigestError';
  }
}

/**
 * Should this notification go immediately vs hold for digest batch?
 * Critical → always immediate. Cadence off → always immediate.
 */
export function shouldSendImmediate(prefs: DigestPrefs, severity: NotifySeverity): boolean {
  if (severity === 'critical') return true;
  return prefs.cadence === 'off';
}

/**
 * Pure: may this severity enter a digest bucket?
 * Critical must never be held — refuse invent silent digests of margin alerts.
 */
export function mayEnterDigest(severity: NotifySeverity): boolean {
  return severity !== 'critical';
}

/** L3 — true when windowMs matches cadence law. */
export type DigestMode = 'immediate' | 'hourly' | 'daily';

const DIGEST_MODES: readonly DigestMode[] = ['immediate', 'hourly', 'daily'];

export function assertDigestMode(raw: string): DigestMode {
  if ((DIGEST_MODES as readonly string[]).includes(raw)) return raw as DigestMode;
  throw new DigestError('notify.digest_mode_unknown', 'preference.invalid_cadence');
}

/**
 * When a non-critical notice should wait for the next summary.
 * Null means send now. Critical is always null. An unset quiet window does
 * not invent one. Hourly and daily boundaries are UTC. A boundary that would
 * fall inside quiet hours waits until that window ends.
 */
export function holdUntilFor(input: { mode: DigestMode; quiet: QuietWindow | null; severity: NotifySeverity; now: Date }): Date | null {
  if (input.severity === 'critical') return null;
  if (input.quiet) {
    const quietEnd = quietReleaseUtc(input.now, input.quiet);
    if (quietEnd) return quietEnd;
  }
  if (input.mode === 'immediate') return null;
  let boundary = nextUtcBoundary(input.now, input.mode);
  if (input.quiet && inQuietHours(boundary, input.quiet)) {
    const extended = quietReleaseUtc(boundary, input.quiet);
    if (extended) boundary = extended;
  }
  return boundary;
}

function nextUtcBoundary(now: Date, mode: 'hourly' | 'daily'): Date {
  const step = mode === 'hourly' ? 3_600_000 : 86_400_000;
  const time = now.getTime();
  return new Date(Math.floor(time / step) * step + step);
}

/** How often the process looks for summaries that are due. Not a user window. */
export const DIGEST_RELEASE_INTERVAL_MS = 60_000;
