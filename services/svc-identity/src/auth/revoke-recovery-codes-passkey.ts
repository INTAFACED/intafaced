/**
 * Revoke all recovery codes only after a verified passkey.
 * Refuse if none enrolled. Reuses requireVerifiedPasskey.
 * No invented challenge.
 */
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { MintApiKeyPasskeyError, requireVerifiedPasskey } from './mint-api-key-passkey.js';

const RecoveryRevokeRow = z.object({ webauthn_creds: z.unknown().optional(), recovery_code_hashes: z.unknown().optional() });

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

export function verifiedPasskeyRevokesAllRecoveryCodes(raw: unknown): void {
  requireVerifiedPasskey(raw);
}

async function revokeOn(q: Queryable, userId: string, lock: boolean): Promise<{ revoked: number }> {
  const rows = RecoveryRevokeRow.array().parse(
    lock
      ? await q`SELECT webauthn_creds, recovery_code_hashes FROM users WHERE id = ${userId} FOR UPDATE`
      : await q`SELECT webauthn_creds, recovery_code_hashes FROM users WHERE id = ${userId} LIMIT 1`,
  );
  const user = rows[0];
  if (!user) throw new MintApiKeyPasskeyError('User not found', 'auth.not_found');
  requireVerifiedPasskey(user.webauthn_creds);
  const hashes = asStringList(user.recovery_code_hashes);
  await q`
    UPDATE users
       SET recovery_code_hashes = ${q.json([] as never)}, updated_at = now()
     WHERE id = ${userId}
  `;
  return { revoked: hashes.length };
}

export async function revokeAllRecoveryCodesAfterPasskey(sql: Sql, input: { userId: string }): Promise<{ revoked: number }> {
  if (typeof sql.begin === 'function') {
    return transaction(sql, (tx) => revokeOn(tx, input.userId, true), { isolation: 'read committed' });
  }
  return revokeOn(sql, input.userId, false);
}
