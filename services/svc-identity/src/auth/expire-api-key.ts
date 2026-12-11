import type { Sql } from 'postgres';
import type { PayStepUpFactorProof } from './auth-service.js';
import { narrowOrGuardedChange, type ApiKeyFactorGate } from './api-key-fresh-factor.js';

export class ExpireApiKeyError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.expires_at_missing' | 'auth.not_found' | 'identity.key_not_live',
  ) {
    super(message);
    this.name = 'ExpireApiKeyError';
  }
}

function requireExpiresAt(value: Date | string | null | undefined): Date {
  if (value === null || value === undefined) {
    throw new ExpireApiKeyError('expiresAt is required', 'auth.expires_at_missing');
  }
  if (typeof value === 'string' && value.trim() === '') {
    throw new ExpireApiKeyError('expiresAt is required', 'auth.expires_at_missing');
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new ExpireApiKeyError('expiresAt is required', 'auth.expires_at_missing');
  }
  return at;
}

export function apiKeyExpired(expiresAt: Date | null | undefined): boolean {
  if (!expiresAt) return false;
  return expiresAt.getTime() <= Date.now();
}

function expiryNarrows(current: Date | null, at: Date): boolean {
  return current === null || at.getTime() <= current.getTime();
}

export type ExpiryCaller = {
  readonly userId: string;
  readonly sid: string;
  readonly kid?: string | undefined;
  readonly sub_account?: string | undefined;
};

export async function expireApiKey(
  deps: { sql: Sql; gate: ApiKeyFactorGate; now?: () => Date },
  caller: ExpiryCaller,
  keyId: string,
  expiresAt: Date | string | null | undefined,
  proof?: PayStepUpFactorProof,
): Promise<{ id: string; expiresAt: Date }> {
  const at = requireExpiresAt(expiresAt);
  return narrowOrGuardedChange({
    sql: deps.sql,
    gate: deps.gate,
    caller,
    proof,
    action: { action: 'expiry_widen', keyId },
    readLocked: async (tx) => {
      const rows = await tx<Array<{ revoked: boolean; expires_at: Date | null }>>`
        SELECT revoked, expires_at FROM api_keys WHERE id = ${keyId} AND user_id = ${caller.userId} FOR UPDATE
      `;
      const row = rows[0];
      if (!row) throw new ExpireApiKeyError('API key not found', 'auth.not_found');
      const now = deps.now?.() ?? new Date();
      if (row.revoked || (row.expires_at !== null && row.expires_at.getTime() <= now.getTime())) {
        throw new ExpireApiKeyError('This key is revoked or has ended; make a new key instead', 'identity.key_not_live');
      }
      return row.expires_at;
    },
    narrows: (current) => expiryNarrows(current, at),
    write: async (tx) => {
      const rows = await tx<Array<{ id: string; expires_at: Date }>>`
        UPDATE api_keys SET expires_at = ${at}
        WHERE id = ${keyId} AND user_id = ${caller.userId} AND revoked = false
        RETURNING id, expires_at
      `;
      const row = rows[0];
      if (!row) throw new ExpireApiKeyError('API key not found', 'auth.not_found');
      return { id: row.id, expiresAt: row.expires_at };
    },
  });
}
