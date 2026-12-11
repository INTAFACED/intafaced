import type { Queryable } from '@intafaced/db';
import type { KycAttempts } from '@intafaced/contracts/identity-kyc-attempts';

export class KycAttemptsError extends Error {
  readonly code = 'kyc.attempts_exhausted' as const;
  constructor(
    message: string,
    readonly details: { readonly retryAfterSeconds: number },
  ) {
    super(message);
    this.name = 'KycAttemptsError';
  }
}

export interface KycAttemptLimit {
  readonly maxDenials: number;
  readonly windowHours: number;
  readonly lockoutHours: number;
}

const MAX_HOURS = 8760;

function whole(raw: string, setting: string, max: number): number {
  const value = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(value) || value < 1 || value > max)
    throw new Error(`${setting} must be a whole number from 1 to ${max}`);
  return value;
}

export function parseKycAttemptLimit(env: {
  IDENTITY_KYC_MAX_DENIALS?: string;
  IDENTITY_KYC_DENIAL_WINDOW_HOURS?: string;
  IDENTITY_KYC_LOCKOUT_HOURS?: string;
}): KycAttemptLimit | null {
  const raw = [env.IDENTITY_KYC_MAX_DENIALS, env.IDENTITY_KYC_DENIAL_WINDOW_HOURS, env.IDENTITY_KYC_LOCKOUT_HOURS];
  const set = raw.filter((v) => v !== undefined && v.trim() !== '');
  if (set.length === 0) return null;
  if (set.length !== 3)
    throw new Error(
      'IDENTITY_KYC_MAX_DENIALS, IDENTITY_KYC_DENIAL_WINDOW_HOURS and IDENTITY_KYC_LOCKOUT_HOURS are set together or not at all',
    );
  return {
    maxDenials: whole(raw[0]!, 'IDENTITY_KYC_MAX_DENIALS', 100),
    windowHours: whole(raw[1]!, 'IDENTITY_KYC_DENIAL_WINDOW_HOURS', MAX_HOURS),
    lockoutHours: whole(raw[2]!, 'IDENTITY_KYC_LOCKOUT_HOURS', MAX_HOURS),
  };
}

export async function readKycAttempts(sql: Queryable, limit: KycAttemptLimit | null, userId: string): Promise<KycAttempts & { now: Date }> {
  if (!limit) {
    const [{ now }] = await sql<[{ now: Date }]>`SELECT now() AS now`;
    return { limit: null, denialsInWindow: null, lockedUntil: null, now };
  }
  const window = `${limit.windowHours} hours`;
  const [row] = await sql<[{ now: Date; in_window: number; locked_until: Date | null }]>`
    WITH recent AS (
      SELECT e.at FROM kyc_case_events e JOIN kyc_cases c ON c.id = e.case_id
      WHERE c.user_id = ${userId} AND e.state = 'rejected' ORDER BY e.at DESC LIMIT ${limit.maxDenials}
    ), span AS (SELECT count(*)::int AS n, max(at) AS newest, min(at) AS oldest FROM recent)
    SELECT now() AS now,
      (SELECT count(*)::int FROM kyc_case_events e JOIN kyc_cases c ON c.id = e.case_id
        WHERE c.user_id = ${userId} AND e.state = 'rejected' AND e.at > now() - ${window}::interval) AS in_window,
      CASE WHEN span.n >= ${limit.maxDenials} AND span.newest - span.oldest <= ${window}::interval
        AND span.newest + ${`${limit.lockoutHours} hours`}::interval > now()
        THEN span.newest + ${`${limit.lockoutHours} hours`}::interval END AS locked_until
    FROM span`;
  return {
    limit: { ...limit },
    denialsInWindow: row.in_window,
    lockedUntil: row.locked_until ? row.locked_until.toISOString() : null,
    now: row.now,
  };
}

export async function assertAttemptsLeft(sql: Queryable, limit: KycAttemptLimit | null, userId: string): Promise<void> {
  const { lockedUntil, now } = await readKycAttempts(sql, limit, userId);
  if (!lockedUntil) return;
  const retryAfterSeconds = Math.max(1, Math.ceil((new Date(lockedUntil).getTime() - now.getTime()) / 1000));
  throw new KycAttemptsError(`Too many rejected verification requests; a new request is refused for ${retryAfterSeconds} more seconds`, {
    retryAfterSeconds,
  });
}
