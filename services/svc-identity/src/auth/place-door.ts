import type { Sql } from 'postgres';
import type { SignInState } from '@intafaced/contracts/identity';
import { apiKeyExpired } from './expire-api-key.js';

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

  /** The sign-in that this session belongs to. Open as long as one of its sessions is, since each renewal of the tokens ends one and begins the next. */
  async signInOf(sessionId: string): Promise<SignInState | null> {
    const [row] = await this.sql<Array<{ user_id: string; is_open: boolean; since: Date }>>`
      SELECT mine.user_id,
             bool_or(each.revoked = false AND (each.expires_at IS NULL OR each.expires_at > now())) AS is_open,
             min(each.created_at) AS since
        FROM sessions mine
        JOIN sessions each ON each.user_id = mine.user_id AND each.family_id = mine.family_id
       WHERE mine.id = ${sessionId}
       GROUP BY mine.user_id
    `;
    return row ? { userId: row.user_id, isOpen: row.is_open, since: row.since.toISOString() } : null;
  }
}
