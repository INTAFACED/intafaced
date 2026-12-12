import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { recordFactorChange, type SignInsAfterChange } from './factor-changed-notice.js';

export async function recordPasswordChange(
  tx: Sql | TransactionSql,
  input: { userId: string; signIns: SignInsAfterChange; now: Date },
): Promise<{ revokedIds: string[]; noticed: boolean }> {
  const { ended: revokedIds } = await recordFactorChange(tx, { ...input, change: 'password_changed', mail: false });
  const [user] = await tx<Array<{ email: string | null; email_verified_at: Date | null }>>`
    SELECT email, email_verified_at FROM users WHERE id = ${input.userId}
  `;
  if (!user?.email || !user.email_verified_at) return { revokedIds, noticed: false };
  const [prior] = await tx<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM mail_outbox WHERE user_id = ${input.userId} AND purpose = 'password-changed'
  `;
  const key = `password-changed:${input.userId}:${(prior?.n ?? 0) + 1}`;
  const rows = await tx<Array<{ id: string }>>`
    INSERT INTO mail_outbox (flow_id, user_id, dedupe_key, body_hash, purpose, recipient, code, expires_at, status, created_at)
    VALUES (
      NULL, ${input.userId}, ${key}, ${createHash('sha256').update(key).digest('hex')}, 'password-changed',
      ${user.email}, NULL, ${input.now}, 'pending', ${input.now}
    )
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id
  `;
  return { revokedIds, noticed: rows.length > 0 };
}
