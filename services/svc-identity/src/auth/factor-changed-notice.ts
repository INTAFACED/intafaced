import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type { EventBus, SECURITY_FACTOR_CHANGES } from '@intafaced/events';

export type FactorChange = (typeof SECURITY_FACTOR_CHANGES)[number];

const EndedRow = z.object({ id: z.string() });

export type SignInsAfterChange =
  | { readonly endAllBut: string | null }
  | {
      readonly endNone:
        'another_factor_already_guards' | 'owner_proved_the_factor' | 'owner_changed_ways_in' | 'no_way_in_changed' | 'no_sign_in_named';
    };

export function endOtherSignIns(actor: { readonly sessionId?: string | undefined }): SignInsAfterChange {
  return actor.sessionId ? { endAllBut: actor.sessionId } : { endNone: 'no_sign_in_named' };
}

const FACTOR_EVENT_EMPTY_CACHE_MS = 15_000;
const TX_SETTLE_GUARD_MS = 2_000;
let factorEventDirtyEpoch = 0;
let factorEventLastWriteAt = 0;
const factorEventEmptyBySql = new WeakMap<Sql, { until: number; epoch: number }>();

export async function recordFactorChange(
  tx: Sql | TransactionSql,
  input: {
    userId: string;
    change: FactorChange;
    signIns: SignInsAfterChange;
    now: Date;
    mail?: boolean;
    trustedDeviceId?: string;
  },
): Promise<{ noticeKey: string; ended: string[] }> {
  const [user] = await tx<Array<{ email: string | null; email_verified_at: Date | null }>>`
    SELECT email, email_verified_at FROM users WHERE id = ${input.userId} FOR UPDATE
  `;
  const [prior] = await tx<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM security_factor_events WHERE user_id = ${input.userId}
  `;
  const key = `factor-changed:${input.userId}:${(prior?.n ?? 0) + 1}`;
  await tx`
    INSERT INTO security_factor_events (user_id, notice_key, change, changed_at, trusted_device_id)
    VALUES (${input.userId}, ${key}, ${input.change}, ${input.now}, ${input.trustedDeviceId ?? null})
    ON CONFLICT (notice_key) DO NOTHING
  `;
  factorEventDirtyEpoch += 1;
  factorEventLastWriteAt = Date.now();
  if (input.mail !== false && user?.email && user.email_verified_at) {
    await tx`
      INSERT INTO mail_outbox (flow_id, user_id, dedupe_key, body_hash, purpose, recipient, code, detail, expires_at, status, created_at)
      VALUES (
        NULL, ${input.userId}, ${key}, ${createHash('sha256').update(key).digest('hex')}, 'factor-changed',
        ${user.email}, NULL, ${input.change}, ${input.now}, 'pending', ${input.now}
      )
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    `;
  }
  if ('endNone' in input.signIns) return { noticeKey: key, ended: [] };
  const ended = EndedRow.array().parse(
    await tx`
      UPDATE sessions SET revoked = true
      WHERE user_id = ${input.userId} AND revoked = false AND id IS DISTINCT FROM ${input.signIns.endAllBut}::uuid
      RETURNING id
    `,
  );
  return { noticeKey: key, ended: ended.map((row) => row.id) };
}

export interface SecurityFactorRelayDeps {
  readonly sql: Sql;
  readonly bus: Pick<EventBus, 'publish'>;
  readonly now: () => Date;
}

export async function relaySecurityFactorEvents(deps: SecurityFactorRelayDeps, limit = 50): Promise<number> {
  const cached = factorEventEmptyBySql.get(deps.sql);
  if (cached && cached.epoch === factorEventDirtyEpoch && Date.now() < cached.until) return 0;
  const startEpoch = factorEventDirtyEpoch;
  const due = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM security_factor_events WHERE published_at IS NULL ORDER BY created_at, id LIMIT ${limit}
  `;
  if (due.length === 0) {
    const doneMs = Date.now();
    if (startEpoch === factorEventDirtyEpoch && doneMs - factorEventLastWriteAt >= TX_SETTLE_GUARD_MS) {
      factorEventEmptyBySql.set(deps.sql, { until: doneMs + FACTOR_EVENT_EMPTY_CACHE_MS, epoch: startEpoch });
    }
    return 0;
  }
  factorEventEmptyBySql.delete(deps.sql);
  let published = 0;
  for (const { id } of due) {
    const sent = await deps.sql.begin(async (tx) => {
      const [row] = await tx<Array<{ user_id: string; notice_key: string; change: FactorChange; changed_at: Date }>>`
        SELECT user_id, notice_key, change, changed_at FROM security_factor_events
        WHERE id = ${id} AND published_at IS NULL FOR UPDATE SKIP LOCKED
      `;
      if (!row) return false;
      await deps.bus.publish(
        'securityFactorChanged',
        { userId: row.user_id, change: row.change, changedAt: new Date(row.changed_at).toISOString(), noticeKey: row.notice_key },
        { idempotencyKey: row.notice_key },
      );
      await tx`UPDATE security_factor_events SET published_at = ${deps.now()} WHERE id = ${id}`;
      return true;
    });
    if (sent) published += 1;
  }
  return published;
}
