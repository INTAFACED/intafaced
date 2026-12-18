import type { Sql, TransactionSql } from 'postgres';
import { MerchantOpsError } from './errors.js';
import { emailInviteToken, normaliseTeamInviteEmail, publishedTeamEmailInviteTtlMs, stashInviteEmail } from './team-email.js';

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface EmailInviteClaimResult {
  readonly claimed: number;
  readonly accepted: number;
}

interface PendingRow {
  id: string;
  merchant_id: string;
  label: string | null;
}

export async function claimEmailTeamInvites(
  sql: Sql,
  input: { userId: string; email: string },
  ttlMs: number | undefined,
): Promise<EmailInviteClaimResult> {
  const email = normaliseTeamInviteEmail(input.email);
  const userId = input.userId.trim();
  if (!email || !USER_ID.test(userId)) throw new MerchantOpsError('pay.team_email_invalid', 'bad_request');
  const ttl = publishedTeamEmailInviteTtlMs(ttlMs);
  if (ttl === undefined) return { claimed: 0, accepted: 0 };
  const token = emailInviteToken(email);

  return sql.begin(async (tx) => {
    const preview = await tx<Array<{ merchant_id: string }>>`
      SELECT merchant_id FROM pay.merchant_team_members
       WHERE user_id = ${token} AND status = 'invited'
         AND updated_at >= now() - (${ttl} * interval '1 millisecond')`;
    const merchantIds = [...new Set(preview.map((row) => row.merchant_id))].sort();
    for (const merchantId of merchantIds) {
      await tx`SELECT id FROM pay.merchants WHERE id = ${merchantId} FOR UPDATE`;
    }
    const pending = await tx<PendingRow[]>`
      SELECT id, merchant_id, label
        FROM pay.merchant_team_members
       WHERE user_id = ${token} AND status = 'invited'
         AND updated_at >= now() - (${ttl} * interval '1 millisecond')
       ORDER BY id
       FOR UPDATE`;
    let claimed = 0;
    for (const row of pending) {
      if (await bindOne(tx, row, userId, token)) claimed += 1;
    }
    return { claimed, accepted: 0 };
  });
}

async function bindOne(tx: TransactionSql, row: PendingRow, userId: string, token: string): Promise<boolean> {
  const existing = await tx<Array<{ id: string; status: string }>>`
    SELECT id, status FROM pay.merchant_team_members
     WHERE merchant_id = ${row.merchant_id} AND user_id = ${userId}
     FOR UPDATE`;
  if (existing[0]) return false;
  const updated = await tx<Array<{ id: string }>>`
    UPDATE pay.merchant_team_members
       SET user_id = ${userId}, label = ${stashInviteEmail(row.label, token)}, updated_at = now()
     WHERE id = ${row.id} AND status = 'invited' AND user_id = ${token}
     RETURNING id`;
  return Boolean(updated[0]);
}
