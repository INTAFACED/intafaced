import { createHmac } from 'node:crypto';
import type { Queryable } from '@intafaced/db';
import { z } from 'zod';

/**
 * Per-source rate cap for identity's mail-sending doors.
 *
 * Each door already caps requests per target (email, handle, or user id). Without a per-source cap,
 * one caller can spray distinct target addresses and trigger mail reputation/cost damage bounded only
 * by the edge's general request throttle. This tracks accepted requests per normalized caller IP
 * (keyed HMAC only, never raw IP) inside each door's own owner-published sliding window, in Postgres,
 * under a transaction-scoped advisory lock acquired before any per-target lock.
 */

type MailSourceDoor = 'signup' | 'email_confirm' | 'login_code' | 'password_reset';

const CountRow = z.object({ n: z.coerce.number().int() });
const CreatedAtRow = z.object({ created_at: z.union([z.date(), z.string()]) });

/** Technical ceiling for an owner-published per-source budget. Not a default. */
const MAX_SOURCE_REQUEST_RATE = 10_000;

export function publishedSourceRateMax(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < 1 || value > MAX_SOURCE_REQUEST_RATE) return undefined;
  return value;
}

/**
 * Normalise the caller address the edge forwarded (`x-intafaced-client-ip` / `x-forwarded-for` / `x-real-ip`).
 * Blank or absent maps to `'unknown'`, so a missing header shares one capped bucket rather than bypassing the cap.
 */
function normalizeSourceAddress(address: string | undefined): string {
  const trimmed = address?.trim().toLowerCase() ?? '';
  if (!trimmed) return 'unknown';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/** Keyed hash of the caller address. The raw IP is never stored. */
export function mailSourceHash(subjectKey: string, address: string | undefined): string {
  return createHmac('sha256', subjectKey)
    .update(`mail-source:${normalizeSourceAddress(address)}`)
    .digest('hex');
}

/** Take the transaction-scoped advisory lock for one door and caller. Always call before any per-target lock. */
export async function lockMailSource(tx: Queryable, door: MailSourceDoor, sourceHash: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`mail-source:${door}`}), hashtext(${sourceHash}))`;
}

/**
 * Count accepted requests from this caller on this door inside the sliding window.
 * Returns `{ allowed: true }` when under `max`, or `{ allowed: false, retryAfterSeconds }` naming when enough
 * earlier requests leave the window for one more to fit (even if the owner lowered `max`).
 */
export async function checkMailSourceCap(
  tx: Queryable,
  input: {
    readonly door: MailSourceDoor;
    readonly sourceHash: string;
    readonly max: number;
    readonly windowSeconds: number;
    readonly now: Date;
  },
): Promise<{ readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number }> {
  const since = new Date(input.now.getTime() - input.windowSeconds * 1000);
  const counted = CountRow.array().parse(
    await tx`
      SELECT count(*)::int AS n FROM mail_source_attempts
      WHERE door = ${input.door} AND source_hash = ${input.sourceHash} AND created_at > ${since}
    `,
  );
  const n = counted[0]?.n ?? 0;
  if (n < input.max) return { allowed: true };
  const freeing = CreatedAtRow.array().parse(
    await tx`
      SELECT created_at FROM mail_source_attempts
      WHERE door = ${input.door} AND source_hash = ${input.sourceHash} AND created_at > ${since}
      ORDER BY created_at OFFSET ${n - input.max} LIMIT 1
    `,
  );
  const oldest = new Date(freeing[0]?.created_at ?? input.now).getTime();
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((oldest + input.windowSeconds * 1000 - input.now.getTime()) / 1000)),
  };
}

/**
 * Record one accepted request from this caller on this door, inside the same transaction as the mail/flow write,
 * and prune expired rows for the same `(door, sourceHash)` under the held advisory lock.
 */
export async function recordMailSourceAttempt(
  tx: Queryable,
  input: {
    readonly door: MailSourceDoor;
    readonly sourceHash: string;
    readonly windowSeconds: number;
    readonly now: Date;
  },
): Promise<void> {
  const since = new Date(input.now.getTime() - input.windowSeconds * 1000);
  await tx`
    DELETE FROM mail_source_attempts
    WHERE door = ${input.door} AND source_hash = ${input.sourceHash} AND created_at <= ${since}
  `;
  await tx`
    INSERT INTO mail_source_attempts (door, source_hash, created_at)
    VALUES (${input.door}, ${input.sourceHash}, ${input.now})
  `;
}
