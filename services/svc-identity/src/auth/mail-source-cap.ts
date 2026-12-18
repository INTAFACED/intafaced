import { createHmac } from 'node:crypto';
import type { Queryable } from '@intafaced/db';
import { z } from 'zod';

type MailSourceDoor = 'email_confirm' | 'login_code' | 'password_reset';

const CountRow = z.object({ n: z.coerce.number().int() });
const CreatedAtRow = z.object({ created_at: z.union([z.date(), z.string()]) });

const MAX_SOURCE_REQUEST_RATE = 10_000;

export function publishedSourceRateMax(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < 1 || value > MAX_SOURCE_REQUEST_RATE) return undefined;
  return value;
}

function normalizeSourceAddress(address: string | undefined): string {
  const trimmed = address?.trim().toLowerCase() ?? '';
  if (!trimmed) return 'unknown';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

export function mailSourceHash(subjectKey: string, address: string | undefined): string {
  return createHmac('sha256', subjectKey)
    .update(`mail-source:${normalizeSourceAddress(address)}`)
    .digest('hex');
}

export async function lockMailSource(tx: Queryable, door: MailSourceDoor, sourceHash: string): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`mail-source:${door}`}), hashtext(${sourceHash}))`;
}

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
