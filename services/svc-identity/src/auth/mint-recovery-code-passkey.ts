/**
 * Mint a one-time recovery code only after a verified passkey.
 * Refuse if none enrolled. Reuses requireVerifiedPasskey and generateRecoveryCodes.
 * Hash stored; plaintext returned once. No invented challenge.
 */
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { MintApiKeyPasskeyError, requireVerifiedPasskey } from './mint-api-key-passkey.js';
import { hashRecoveryCode } from './passwords.js';
import { generateRecoveryCodes } from './totp.js';

const RecoveryMintRow = z.object({ webauthn_creds: z.unknown().optional(), recovery_code_hashes: z.unknown().optional() });

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

export function verifiedPasskeyMintsRecoveryCode(raw: unknown): void {
  requireVerifiedPasskey(raw);
}

async function mintOn(q: Queryable, userId: string, lock: boolean): Promise<{ code: string }> {
  const rows = RecoveryMintRow.array().parse(
    lock
      ? await q`SELECT webauthn_creds, recovery_code_hashes FROM users WHERE id = ${userId} FOR UPDATE`
      : await q`SELECT webauthn_creds, recovery_code_hashes FROM users WHERE id = ${userId} LIMIT 1`,
  );
  const user = rows[0];
  if (!user) throw new MintApiKeyPasskeyError('User not found', 'auth.not_found');
  requireVerifiedPasskey(user.webauthn_creds);
  const code = generateRecoveryCodes(1).find((item) => item.length > 0);
  if (!code) {
    throw new MintApiKeyPasskeyError('recovery code mint failed', 'auth.passkey_verify_unavailable');
  }
  const hashes = asStringList(user.recovery_code_hashes);
  hashes.push(await hashRecoveryCode(code));
  await q`
    UPDATE users
       SET recovery_code_hashes = ${q.json(hashes as never)}, updated_at = now()
     WHERE id = ${userId}
  `;
  return { code };
}

export async function mintRecoveryCodeAfterPasskey(sql: Sql, input: { userId: string }): Promise<{ code: string }> {
  if (typeof sql.begin === 'function') {
    return transaction(sql, (tx) => mintOn(tx, input.userId, true), { isolation: 'read committed' });
  }
  return mintOn(sql, input.userId, false);
}
