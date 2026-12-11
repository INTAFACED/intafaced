import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import type { EventBus, SECURITY_FACTOR_CHANGES } from '@intafaced/events';

export type FactorChange = (typeof SECURITY_FACTOR_CHANGES)[number];

export async function queueFactorChangedNotice(
  tx: Sql | TransactionSql,
  input: { userId: string; change: FactorChange; now: Date; mail?: boolean; trustedDeviceId?: string },
): Promise<string> {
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
  return key;
}

export interface SecurityFactorRelayDeps {
  readonly sql: Sql;
  readonly bus: Pick<EventBus, 'publish'>;
  readonly now: () => Date;
}

export async function relaySecurityFactorEvents(deps: SecurityFactorRelayDeps, limit = 50): Promise<number> {
  const due = await deps.sql<Array<{ id: string }>>`
    SELECT id FROM security_factor_events WHERE published_at IS NULL ORDER BY created_at, id LIMIT ${limit}
  `;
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
