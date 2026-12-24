import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type { MailPurpose, PasswordResetMail } from './password-reset.js';
import { generateToken, hashToken } from './passwords.js';
import { markSelfFreezeEventsDirty } from './self-freeze-events.js';

const FREEZE_LINK_PURPOSES: ReadonlySet<MailPurpose> = new Set<MailPurpose>([
  'password-changed',
  'factor-changed',
  'email-change-notice',
  'mfa-reset-started',
  'mfa-reset-cancelled',
  'mfa-reset-completed',
  'support-recovery-used',
  'self-freeze-lift-asked',
]);

export const FREEZE_LINK_INVALID = 'identity.freeze_link_invalid';

const FREEZE_LINK_REASON = 'compromise';

export class FreezeLinkError extends Error {
  constructor(readonly code: typeof FREEZE_LINK_INVALID) {
    super('That freeze link does not work.');
    this.name = 'FreezeLinkError';
  }
}

export type SelfFreezeRow = { id: string; reason: 'compromise' | 'temporary' | 'personal'; since: Date; changed: boolean };

export async function endAllAccess(tx: Queryable, userId: string): Promise<{ sessions: number; keys: number }> {
  const sessions = await tx`UPDATE sessions SET revoked = true WHERE user_id = ${userId} AND revoked = false RETURNING id`;
  const keys = await tx`
    UPDATE api_keys SET revoked = true, revoked_at = now(), revoked_cause = 'account_freeze'
    WHERE user_id = ${userId} AND revoked = false RETURNING id`;
  await tx`UPDATE oauth_tokens SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL`;
  return { sessions: sessions.length, keys: keys.length };
}

export async function compromiseFreezeHolds(tx: Queryable, userId: string): Promise<boolean> {
  const rows = await tx`
    SELECT 1 FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen' AND reason = 'compromise'`;
  return rows.length > 0;
}

export async function recordPasswordRenewedByMail(tx: Queryable, userId: string): Promise<void> {
  await tx`UPDATE account_self_freezes SET password_renewed_at = now() WHERE user_id = ${userId} AND state = 'frozen'`;
}

export async function applySelfFreeze(tx: Queryable, userId: string, reason: SelfFreezeRow['reason']): Promise<SelfFreezeRow> {
  await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  const open = await tx<Array<{ id: string; reason: SelfFreezeRow['reason']; since: Date }>>`
    SELECT id, reason, since FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`;
  if (open[0]) {
    if (reason !== 'compromise' || open[0].reason === 'compromise') return { ...open[0], changed: false };
    await tx`
      UPDATE account_self_freezes SET reason = 'compromise', lift_asked_at = NULL, password_renewed_at = NULL WHERE id = ${open[0].id}`;
    await endAllAccess(tx, userId);
    return { id: open[0].id, reason, since: open[0].since, changed: true };
  }
  const made = await tx<Array<{ id: string; since: Date }>>`
    INSERT INTO account_self_freezes (user_id, reason) VALUES (${userId}, ${reason}) RETURNING id, since`;
  markSelfFreezeEventsDirty();
  await endAllAccess(tx, userId);
  return { id: made[0]!.id, reason, since: made[0]!.since, changed: true };
}

const addressHash = (email: string) => hashToken(email.trim().toLowerCase());

async function noticeAccount(
  sql: Sql,
  message: { readonly userId?: string; readonly email: string },
): Promise<{ id: string; email: string } | null> {
  const rows = message.userId
    ? await sql<Array<{ id: string; email: string }>>`
        SELECT id, email::text AS email FROM users WHERE id = ${message.userId} AND status <> 'closed'`
    : await sql<Array<{ id: string; email: string }>>`
        SELECT id, email::text AS email FROM users
        WHERE email = ${message.email} AND email_verified_at IS NOT NULL AND status <> 'closed'`;
  return rows[0] ?? null;
}

export async function mintFreezeLink(
  sql: Sql,
  message: { readonly userId?: string; readonly email: string; readonly purpose?: MailPurpose },
): Promise<string | null> {
  const account = await noticeAccount(sql, message);
  if (!account) return null;
  const token = generateToken(32);
  const purpose = message.purpose ?? 'password-reset';
  await transaction(sql, async (tx) => {
    if (purpose === 'email-change-notice') await tx`DELETE FROM self_freeze_links WHERE user_id = ${account.id} AND used_at IS NULL`;
    await tx`
      INSERT INTO self_freeze_links (user_id, token_hash, email_hash, purpose)
      VALUES (${account.id}, ${hashToken(token)}, ${addressHash(account.email)}, ${purpose})`;
  });
  return token;
}

export function withFreezeLink(
  mail: PasswordResetMail,
  sql: Sql,
  log: { warn(obj: Record<string, unknown>, msg: string): void },
): PasswordResetMail {
  return {
    async send(message) {
      if (!FREEZE_LINK_PURPOSES.has(message.purpose ?? 'password-reset')) return mail.send(message);
      const freezeToken = await mintFreezeLink(sql, message).catch((err: unknown) => {
        log.warn({ purpose: message.purpose, err: err instanceof Error ? err.message : String(err) }, 'auth.freeze_link_mint_failed');
        return null;
      });
      return mail.send(freezeToken ? { ...message, freezeToken } : message);
    },
  };
}

export type FreezeLinkResult = {
  userId: string;
  since: Date;
  firstUse: boolean;
  changed: boolean;
  frozenNow: boolean;
};

export async function redeemFreezeLink(sql: Sql, input: { token: string }): Promise<FreezeLinkResult> {
  const token = input.token.trim();
  if (token.length === 0 || token.length > 200) throw new FreezeLinkError(FREEZE_LINK_INVALID);
  const presented = hashToken(token);
  return transaction(sql, async (tx) => {
    const links = await tx<
      Array<{
        id: string;
        user_id: string;
        purpose: string;
        email_hash: string;
        used_at: Date | null;
        freeze_id: string | null;
        frozen_since: Date | null;
      }>
    >`SELECT id, user_id, email_hash, used_at, freeze_id, frozen_since FROM self_freeze_links WHERE token_hash = ${presented} FOR UPDATE`;
    const link = links[0];
    if (!link) throw new FreezeLinkError(FREEZE_LINK_INVALID);
    const users = await tx<Array<{ status: string; email: string }>>`
      SELECT status, email::text AS email FROM users WHERE id = ${link.user_id} FOR UPDATE`;
    const user = users[0];
    if (!user || user.status === 'closed' || addressHash(user.email) !== link.email_hash) throw new FreezeLinkError(FREEZE_LINK_INVALID);
    if (link.used_at && link.frozen_since) {
      const still = await tx`SELECT 1 FROM account_self_freezes WHERE id = ${link.freeze_id} AND state = 'frozen'`;
      return { userId: link.user_id, since: link.frozen_since, firstUse: false, changed: false, frozenNow: still.length > 0 };
    }
    const freeze = await applySelfFreeze(tx, link.user_id, FREEZE_LINK_REASON);
    let changed = freeze.changed;
    if (!changed) {
      await tx`UPDATE account_self_freezes SET lift_asked_at = NULL, password_renewed_at = NULL WHERE id = ${freeze.id}`;
      const ended = await endAllAccess(tx, link.user_id);
      changed = ended.sessions + ended.keys > 0;
    }
    await tx`
      UPDATE self_freeze_links SET used_at = now(), freeze_id = ${freeze.id}, frozen_since = ${freeze.since}
      WHERE id = ${link.id}`;
    return { userId: link.user_id, since: freeze.since, firstUse: true, changed, frozenNow: true };
  });
}
