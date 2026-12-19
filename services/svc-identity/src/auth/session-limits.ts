import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { IDENTITY_SESSION_SETTINGS } from '@intafaced/contracts/identity-session-settings-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from '../record-refusal.js';
import { IDENTITY_SET_IDLE_SIGNOUT } from '@intafaced/contracts/identity-set-idle-signout-procedures';

export type SessionLimits = { idleSeconds: number | null; maxConcurrent: number | null };
export const SESSION_SETTING_OUT_OF_RANGE = 'identity.session_setting_out_of_range' as const;

function wholeAboveZero(name: string, raw: string | undefined, max: number): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = raw.trim();
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > max) throw new Error(`${name} must be a whole number above zero, at most ${max}`);
  return Number(value);
}

export function parseSessionLimits(
  env: { SESSION_IDLE_SECONDS?: string | undefined; SESSION_MAX_CONCURRENT?: string | undefined },
  tokens: { accessTtlSeconds: number },
): SessionLimits {
  const idleSeconds = wholeAboveZero('SESSION_IDLE_SECONDS', env.SESSION_IDLE_SECONDS, 31_536_000);
  if (idleSeconds !== null && idleSeconds < tokens.accessTtlSeconds) {
    throw new Error(`SESSION_IDLE_SECONDS must be at least one access token's life (JWT_ACCESS_TTL_SECONDS, ${tokens.accessTtlSeconds})`);
  }
  return { idleSeconds, maxConcurrent: wholeAboveZero('SESSION_MAX_CONCURRENT', env.SESSION_MAX_CONCURRENT, 10_000) };
}

export function effectiveIdleSeconds(ownerSeconds: number | null, ownSeconds: number | null): number | null {
  if (ownerSeconds === null) return ownSeconds;
  if (ownSeconds === null) return ownerSeconds;
  return Math.min(ownerSeconds, ownSeconds);
}

export function ownIdleRange(limits: SessionLimits, tokens: { accessTtlSeconds: number; refreshTtlSeconds: number }) {
  return { min: tokens.accessTtlSeconds, max: limits.idleSeconds ?? tokens.refreshTtlSeconds };
}

export async function endOldestBeyondLimit(tx: Queryable, userId: string, maxConcurrent: number | null): Promise<string[]> {
  if (maxConcurrent === null) return [];
  const live = await tx<Array<{ family_id: string }>>`
    SELECT family_id FROM sessions
    WHERE user_id = ${userId}
    GROUP BY family_id
    HAVING bool_or(revoked = false AND expires_at > now())
    ORDER BY min(created_at) ASC, family_id ASC`;
  const over = live.length - maxConcurrent + 1;
  if (over <= 0) return [];
  const families = live.slice(0, over).map((row) => row.family_id);
  const ended = await tx<Array<{ id: string }>>`
    UPDATE sessions SET revoked = true
    WHERE user_id = ${userId} AND revoked = false AND family_id IN ${tx(families)}
    RETURNING id`;
  await tx`
    UPDATE sessions SET rotated_at = NULL, successor_id = NULL, successor_refresh = NULL
    WHERE user_id = ${userId} AND family_id IN ${tx(families)} AND (rotated_at IS NOT NULL OR successor_id IS NOT NULL)`;
  return ended.map((row) => row.id);
}

export function createSessionSettingsRouter(
  sql: Sql,
  limits: SessionLimits,
  tokens: { accessTtlSeconds: number; refreshTtlSeconds: number },
) {
  const range = ownIdleRange(limits, tokens);
  async function view(userId: string) {
    const [row] = await sql<Array<{ idle_signout_seconds: number | null }>>`SELECT idle_signout_seconds FROM users WHERE id = ${userId}`;
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'auth.not_found' });
    const own = row.idle_signout_seconds;
    return {
      owner: { idleSeconds: limits.idleSeconds, maxDevices: limits.maxConcurrent },
      own: { idleSeconds: own },
      range: { minSeconds: range.min, maxSeconds: range.max },
      appliedIdleSeconds: effectiveIdleSeconds(limits.idleSeconds, own),
      absoluteSeconds: tokens.refreshTtlSeconds,
    };
  }
  return router({
    sessionSettings: mountRecord(IDENTITY_SESSION_SETTINGS, ({ ctx }) => view(ctx.principal.userId), codedRefusal),

    setIdleSignout: mountRecord(
      IDENTITY_SET_IDLE_SIGNOUT,
      async ({ ctx, input }) => {
        if (input.seconds !== null && (input.seconds < range.min || input.seconds > range.max)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `Choose an idle sign-out from ${range.min} to ${range.max} seconds. [${SESSION_SETTING_OUT_OF_RANGE}]`,
            cause: { code: SESSION_SETTING_OUT_OF_RANGE },
          });
        }
        await sql`UPDATE users SET idle_signout_seconds = ${input.seconds} WHERE id = ${ctx.principal.userId}`;
        return view(ctx.principal.userId);
      },
      codedRefusal,
    ),
  });
}
