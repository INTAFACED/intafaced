import type { Queryable } from '@intafaced/db';
import type { TransactionSql } from 'postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import { AuthError, type AuthService } from './auth-service.js';
import { apiKeyAccountAllowed, ApiKeyAccountError, requireAccountId } from './api-key-account.js';
import { inTransaction } from './api-key-request-sign.js';
import { apiKeyExpired } from './expire-api-key.js';
import { hashToken } from './passwords.js';

export const requestAccountAls = new AsyncLocalStorage<string | undefined>();

export async function bindApiKeyAccount(
  sql: Queryable,
  userId: string,
  keyId: string,
  accountId: string | null | undefined,
): Promise<{ id: string; accountId: string }> {
  const id = requireAccountId(accountId);
  return inTransaction(sql, async (tx) => {
    const owned = await tx<Array<{ id: string; parent_user_id: string; revoked: boolean }>>`
      SELECT id, parent_user_id, revoked FROM sub_accounts WHERE id = ${id} FOR UPDATE
    `;
    const acc = owned[0];
    if (!acc || acc.parent_user_id !== userId) {
      throw new ApiKeyAccountError('Account not found or not owned by caller', 'auth.account_denied');
    }
    if (acc.revoked) {
      throw new ApiKeyAccountError('Account is revoked', 'auth.account_revoked');
    }
    const rows = await tx<Array<{ id: string; account_id: string | null }>>`
      UPDATE api_keys
      SET account_id = ${id}
      WHERE id = ${keyId} AND user_id = ${userId} AND revoked = false
        AND EXISTS (
          SELECT 1 FROM sub_accounts
          WHERE id = ${id} AND parent_user_id = ${userId} AND revoked = false
        )
      RETURNING id, account_id
    `;
    const row = rows[0];
    if (!row?.account_id) throw new ApiKeyAccountError('API key not found', 'auth.not_found');
    return { id: row.id, accountId: row.account_id };
  });
}

export function publishedPortfolioKeyCap(cap: number | null): number {
  if (cap === null) {
    throw new ApiKeyAccountError('The number of keys a sub-account may hold is not set', 'identity.portfolio_key_cap_unset');
  }
  return cap;
}

export async function assertPortfolioKeyRoom(
  tx: TransactionSql,
  userId: string,
  accountId: string,
  cap: number,
  exceptKeyId: string | null = null,
): Promise<void> {
  await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  const live = await tx<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM api_keys
    WHERE user_id = ${userId} AND account_id = ${accountId} AND revoked = false AND (expires_at IS NULL OR expires_at > now())
      AND id IS DISTINCT FROM ${exceptKeyId}
  `;
  if ((live[0]?.n ?? 0) >= cap) {
    throw new ApiKeyAccountError('This sub-account holds as many keys as it may', 'identity.portfolio_key_cap_reached');
  }
}

export async function assertApiKeyAccount(
  sql: Queryable,
  userId: string,
  keyId: string,
  accountId: string | null | undefined,
): Promise<{ id: string; accountId: string }> {
  const presented = requireAccountId(accountId);
  const id = typeof keyId === 'string' ? keyId.trim() : '';
  if (!id) throw new ApiKeyAccountError('API key not found', 'auth.not_found');
  const rows = await sql<
    Array<{
      id: string;
      account_id: string | null;
      revoked: boolean;
      expires_at?: Date | null;
      sub_account_id?: string | null;
      sub_account_owner?: string | null;
      sub_account_revoked?: boolean | null;
    }>
  >`
    SELECT k.id, k.account_id, k.revoked, k.expires_at,
           s.id AS sub_account_id, s.parent_user_id AS sub_account_owner, s.revoked AS sub_account_revoked
    FROM api_keys k
    LEFT JOIN sub_accounts s ON s.id = k.account_id
    WHERE k.id = ${id} AND k.user_id = ${userId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row || row.revoked || apiKeyExpired(row.expires_at)) {
    throw new ApiKeyAccountError('API key not found', 'auth.not_found');
  }
  if (!apiKeyAccountAllowed(row.account_id, presented)) {
    throw new ApiKeyAccountError('API key is not bound to this account', 'auth.account_mismatch');
  }
  if (!row.sub_account_id || row.sub_account_owner !== userId) {
    throw new ApiKeyAccountError('Account not found or not owned by caller', 'auth.account_denied');
  }
  if (row.sub_account_revoked) {
    throw new ApiKeyAccountError('Account is revoked', 'auth.account_revoked');
  }
  return { id: row.id, accountId: presented };
}

export function installApiKeyAccountExchange(auth: AuthService, sql: Queryable): void {
  const orig = auth.exchangeApiKey.bind(auth);
  auth.exchangeApiKey = async (key: string, requestOrigin?: string | null) => {
    const rows = await sql<
      Array<{
        account_id: string | null;
        user_id?: string | null;
        sub_account_id?: string | null;
        sub_account_owner?: string | null;
        sub_account_revoked?: boolean | null;
      }>
    >`
      SELECT k.account_id, k.user_id,
             s.id AS sub_account_id, s.parent_user_id AS sub_account_owner, s.revoked AS sub_account_revoked
      FROM api_keys k
      LEFT JOIN sub_accounts s ON s.id = k.account_id
      WHERE k.key_hash = ${hashToken(key)} AND k.revoked = false
    `;
    const row = rows[0];
    if (row?.account_id) {
      if (!apiKeyAccountAllowed(row.account_id, requestAccountAls.getStore())) {
        throw new AuthError('Invalid credentials', 'auth.invalid_credentials');
      }
      if (!row.sub_account_id || row.sub_account_owner !== row.user_id || row.sub_account_revoked) {
        throw new AuthError('API key is revoked', 'auth.api_key_revoked');
      }
    }
    return orig(key, requestOrigin);
  };
}
