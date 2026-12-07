import type { Sql } from 'postgres';
import { apiKeyExpired } from './expire-api-key.js';

/**
 * PLACE DOOR for one API key or one session.
 *
 * After the user revokes either credential it cannot place, and its private
 * stream/COD must not keep firing as live. Fail-closed:
 *   - missing / empty / unknown id → denied (no existence oracle)
 *   - revoked (session also: expired) → revoked
 *   - API key past expiresAt → revoked (no invented clock; uses the stored instant)
 *
 * Ownership snapshots are { id, userId, revoked } plus stored bind lists.
 * Empty arrays stay empty (unset). Unbound account and missing expiry are
 * omitted — never invent localhost, a product, an account, or a clock.
 * No permission scopes flatten (`productScopes` is the restriction list).
 */
export type ApiKeyOwnershipSnapshot = {
  id: string;
  userId: string;
  revoked: boolean;
  productScopes: string[];
  originAllowlist: string[];
  domainWhitelist: string[];
  ipAllowlist: string[];
  requireSignature: boolean;
  requireNonEmptyIpAllowlist: boolean;
  accountId?: string;
  expiresAt?: Date;
};

export class PlaceDoorError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.api_key_denied' | 'auth.api_key_revoked' | 'auth.session_denied' | 'auth.session_revoked',
  ) {
    super(message);
    this.name = 'PlaceDoorError';
  }
}

export class PlaceDoor {
  constructor(private readonly sql: Sql) {}

  async getApiKeyOwnership(keyId: string): Promise<ApiKeyOwnershipSnapshot | null> {
    const rows = await this.sql<
      Array<{
        id: string;
        user_id: string;
        revoked: boolean;
        expires_at: Date | null;
        domain_whitelist: string[] | null;
        ip_allowlist: string[] | null;
        account_id: string | null;
        product_scopes: string[] | null;
        require_signature: boolean | null;
        require_non_empty_ip_allowlist: boolean | null;
        sub_account_id?: string | null;
        sub_account_owner?: string | null;
        sub_account_revoked?: boolean | null;
      }>
    >`
      SELECT k.id, k.user_id, k.revoked, k.expires_at, k.domain_whitelist, k.ip_allowlist, k.account_id, k.product_scopes,
             k.require_signature, k.require_non_empty_ip_allowlist,
             s.id AS sub_account_id, s.parent_user_id AS sub_account_owner, s.revoked AS sub_account_revoked
        FROM api_keys k
        LEFT JOIN sub_accounts s ON s.id = k.account_id
       WHERE k.id = ${keyId}
       LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    const origins = row.domain_whitelist ?? [];
    const boundSubInvalid =
      Boolean(row.account_id) &&
      row.sub_account_revoked !== undefined &&
      (!row.sub_account_id || row.sub_account_owner !== row.user_id || row.sub_account_revoked === true);
    const snap: ApiKeyOwnershipSnapshot = {
      id: row.id,
      userId: row.user_id,
      revoked: row.revoked || apiKeyExpired(row.expires_at) || boundSubInvalid,
      productScopes: row.product_scopes ?? [],
      originAllowlist: origins,
      domainWhitelist: origins,
      ipAllowlist: row.ip_allowlist ?? [],
      requireSignature: row.require_signature === true,
      requireNonEmptyIpAllowlist: row.require_non_empty_ip_allowlist === true,
    };
    if (row.account_id) snap.accountId = row.account_id;
    if (row.expires_at) snap.expiresAt = row.expires_at;
    return snap;
  }

  async assertApiKeyLive(keyId: string): Promise<{ id: string; userId: string }> {
    const id = typeof keyId === 'string' ? keyId.trim() : '';
    if (!id) {
      throw new PlaceDoorError('API key not found', 'auth.api_key_denied');
    }
    const row = await this.getApiKeyOwnership(id);
    if (!row) {
      throw new PlaceDoorError('API key not found', 'auth.api_key_denied');
    }
    if (row.revoked) {
      throw new PlaceDoorError('API key is revoked', 'auth.api_key_revoked');
    }
    return { id: row.id, userId: row.userId };
  }

  async getSessionOwnership(sessionId: string): Promise<{ id: string; userId: string; revoked: boolean } | null> {
    const rows = await this.sql<Array<{ id: string; user_id: string; revoked: boolean; expires_at?: Date | null }>>`
      SELECT id, user_id, revoked, expires_at
        FROM sessions
       WHERE id = ${sessionId}
       LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    const expired = row.expires_at != null && row.expires_at.getTime() <= Date.now();
    return { id: row.id, userId: row.user_id, revoked: row.revoked || expired };
  }

  async assertSessionLive(sessionId: string): Promise<{ id: string; userId: string }> {
    const id = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!id) {
      throw new PlaceDoorError('Session not found', 'auth.session_denied');
    }
    const rows = await this.sql<Array<{ id: string; user_id: string; revoked: boolean; expires_at: Date }>>`
      SELECT id, user_id, revoked, expires_at
        FROM sessions
       WHERE id = ${id}
       LIMIT 1
    `;
    const row = rows[0];
    if (!row) {
      throw new PlaceDoorError('Session not found', 'auth.session_denied');
    }
    if (row.revoked || row.expires_at.getTime() <= Date.now()) {
      throw new PlaceDoorError('Session is revoked', 'auth.session_revoked');
    }
    return { id: row.id, userId: row.user_id };
  }
}
