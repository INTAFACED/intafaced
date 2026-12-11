import type { Sql } from 'postgres';
import { requireScope, type Principal } from '@intafaced/auth';
import { armCancelAllAfter as planArm } from '../futures/cancel-all-after.js';
import { captureAlgoPlaceGrant, parseAlgoPlaceGrant, principalFromAlgoGrant } from '../algo/durable-principal.js';
import { TradeError, type OrderRecord } from './types.js';
import { TradeService } from './trade-service.js';

type Host = {
  sql: Sql;
  now: () => Date;
  cancelAllOrders: (principal: Principal) => Promise<OrderRecord[]>;
};

export interface ArmedCountdown {
  readonly armed: boolean;
  readonly timeoutSec: number;
  readonly deadline: Date | null;
}

export interface CancelAllAfterHost {
  armCancelAllAfter(
    principal: Principal,
    timeoutSec: number,
    published: readonly number[] | null,
    graceMs?: number,
  ): Promise<ArmedCountdown>;
  sweepCancelAllAfter(): Promise<CancelAllAfterSweep>;
  readCancelAllAfter(principal: Principal): Promise<ArmedCountdown>;
}

export interface CancelAllAfterSweep {
  readonly examined: number;
  readonly fired: number;
  readonly unavailable: number;
  readonly failed: number;
}

const MAX_PER_PASS = 200;

async function arm(
  host: Host,
  principal: Principal,
  timeoutSec: number,
  published: readonly number[] | null,
  graceMs: number,
): Promise<ArmedCountdown> {
  requireScope(principal, 'trade:write');
  if (timeoutSec === 0) {
    await host.sql`DELETE FROM trade.cancel_all_after WHERE user_id = ${principal.userId}`;
    return { armed: false, timeoutSec: 0, deadline: null };
  }
  if (!Number.isSafeInteger(timeoutSec) || timeoutSec < 0) {
    throw new TradeError('cancel-all-after timeout must be a whole number of seconds', 'trade.cancel_all_after_rejected');
  }
  if (published === null || published.length === 0) {
    throw new TradeError('cancel-all-after timeouts are not published; trade does not invent one', 'trade.cancel_all_after_unset');
  }
  const now = host.now();
  const planned = planArm({
    callerId: principal.userId,
    timeoutSec,
    publishedTimeouts: published,
    nowMs: now.getTime(),
    countdownId: `${principal.userId}:${now.getTime()}`,
  });
  if (!planned.ok || planned.armed === null) {
    throw new TradeError('that cancel-all-after timeout is not one of the published values', 'trade.cancel_all_after_rejected');
  }
  const deadline = new Date(planned.armed.deadlineMs);
  if (!(principal.expiresAt instanceof Date) || principal.expiresAt.getTime() < deadline.getTime() + graceMs) {
    throw new TradeError(
      'cancel-all-after needs a credential with a known expiry that outlasts the deadline plus the sweep window; renew the credential first',
      'trade.cancel_all_after_rejected',
    );
  }
  await host.sql`
    INSERT INTO trade.cancel_all_after (user_id, timeout_sec, deadline_at, grant_claims, grant_expires_at, armed_at)
    VALUES (${principal.userId}, ${timeoutSec}, ${deadline}, ${host.sql.json(captureAlgoPlaceGrant(principal) as never)}, ${principal.expiresAt}, ${now})
    ON CONFLICT (user_id) DO UPDATE SET
      timeout_sec = EXCLUDED.timeout_sec,
      deadline_at = EXCLUDED.deadline_at,
      grant_claims = EXCLUDED.grant_claims,
      grant_expires_at = EXCLUDED.grant_expires_at,
      armed_at = EXCLUDED.armed_at
  `;
  return { armed: true, timeoutSec, deadline };
}

async function read(host: Host, principal: Principal): Promise<ArmedCountdown> {
  requireScope(principal, 'trade:read');
  const rows = await host.sql<Array<{ timeout_sec: number; deadline_at: Date }>>`
    SELECT timeout_sec, deadline_at FROM trade.cancel_all_after WHERE user_id = ${principal.userId}
  `;
  const row = rows[0];
  return row
    ? { armed: true, timeoutSec: Number(row.timeout_sec), deadline: new Date(row.deadline_at) }
    : { armed: false, timeoutSec: 0, deadline: null };
}

async function sweep(host: Host): Promise<CancelAllAfterSweep> {
  const now = host.now();
  const rows = await host.sql<Array<{ user_id: string; deadline_at: Date; grant_claims: unknown; grant_expires_at: Date }>>`
    SELECT user_id, deadline_at, grant_claims, grant_expires_at
      FROM trade.cancel_all_after
     WHERE deadline_at <= ${now}
     ORDER BY deadline_at
     LIMIT ${MAX_PER_PASS}
  `;
  let fired = 0;
  let unavailable = 0;
  let failed = 0;
  const drop = (userId: string, deadline: Date) =>
    host.sql`DELETE FROM trade.cancel_all_after WHERE user_id = ${userId} AND deadline_at = ${deadline}`;
  for (const row of rows) {
    const deadline = new Date(row.deadline_at);
    const grant = parseAlgoPlaceGrant(row.grant_claims);
    let principal: Principal | null = null;
    if (grant) {
      try {
        principal = principalFromAlgoGrant({ userId: row.user_id, grant, expiresAt: new Date(row.grant_expires_at), now });
      } catch {
        principal = null;
      }
    }
    if (principal === null) {
      unavailable += 1;
      await drop(row.user_id, deadline);
      continue;
    }
    try {
      await host.cancelAllOrders(principal);
      await drop(row.user_id, deadline);
      fired += 1;
    } catch {
      failed += 1;
    }
  }
  return { examined: rows.length, fired, unavailable, failed };
}

export function withCancelAllAfter(Base: typeof TradeService): typeof TradeService {
  return class CancelAllAfter extends Base {
    armCancelAllAfter(principal: Principal, timeoutSec: number, published: readonly number[] | null, graceMs = 0) {
      return arm(this as unknown as Host, principal, timeoutSec, published, graceMs);
    }

    sweepCancelAllAfter() {
      return sweep(this as unknown as Host);
    }

    readCancelAllAfter(principal: Principal) {
      return read(this as unknown as Host, principal);
    }
  };
}
