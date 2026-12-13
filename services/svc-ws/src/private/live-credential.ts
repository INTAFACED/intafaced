import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { accountStateSchema, apiKeyOwnershipSchema, sessionOwnershipSchema } from '@intafaced/contracts/identity';
import { apiKeyIpAllowed } from './caller-ip.js';
import { apiKeyOriginAllowed } from './key-origin.js';
import { apiKeyProductAllowed, STREAM_PRODUCT } from './key-product.js';
import { assertKeyNotExpired, optionalExpiresAt, KeyExpiresError } from './key-expires.js';
import { assertApiKeyAccount, optionalAccountIdFromBody, KeyAccountError } from './key-account.js';
import { assertUserActive, UserStatusError, type UserStatus } from './user-status.js';
import { assertIdentitySessionPasskey, SessionPasskeyError } from './session-passkey.js';

export type OwnershipSnapshot = {
  readonly id: string;
  readonly userId: string;
  readonly revoked: boolean;
  readonly ipAllowlist?: readonly string[];
  readonly originAllowlist?: readonly string[];
  readonly productAllowlist?: readonly string[];
  readonly expiresAt?: Date;
  readonly accountId?: string;
  readonly requireSignature?: boolean;
  readonly requireNonEmptyIpAllowlist?: boolean;
};

export type AccountStatusSnapshot = {
  readonly userId: string;
  readonly status: UserStatus;
};

export type LiveCredentialErrorCode =
  | 'unavailable'
  | 'auth.api_key_denied'
  | 'auth.api_key_revoked'
  | 'auth.signature_required'
  | 'auth.ip_allowlist_required'
  | 'auth.ip_not_allowed'
  | 'auth.domain_not_allowed'
  | 'auth.product_not_allowed'
  | 'auth.api_key_expired'
  | 'auth.clock_missing'
  | 'auth.account_required'
  | 'auth.account_mismatch'
  | 'auth.account_frozen'
  | 'auth.session_denied'
  | 'auth.session_revoked'
  | 'auth.passkey_missing'
  | 'auth.passkey_verify_unavailable';

export class LiveCredentialError extends Error {
  constructor(
    message: string,
    readonly code: LiveCredentialErrorCode,
  ) {
    super(message);
    this.name = 'LiveCredentialError';
  }
}

export interface LiveCredentialPort {
  getSession(sessionId: string): Promise<OwnershipSnapshot | null>;
  getApiKey(keyId: string): Promise<OwnershipSnapshot | null>;
  getAccount?(userId: string): Promise<AccountStatusSnapshot | null>;
  sessionPasskey?: {
    readonly identityUrl: string;
    readonly identityOwnershipSecret: string;
    readonly fetch?: typeof globalThis.fetch;
    readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  };
}

export type LiveCredentialInput = {
  readonly userId: string;
  readonly sessionId: string;
  readonly apiKeyId?: string;
  readonly callerIp?: string | null;
  readonly requestOrigin?: string | null;
  readonly now?: Date | string | number | null;
  readonly accountId?: string | null;
  readonly signedMint?: boolean;
};

function unavailable(cause?: unknown): LiveCredentialError {
  const err = new LiveCredentialError('Live credential source unavailable', 'unavailable');
  if (cause !== undefined) {
    (err as Error & { cause?: unknown }).cause = cause;
  }
  return err;
}

async function load<T>(read: () => Promise<T | null>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof LiveCredentialError) throw err;
    throw unavailable(err);
  }
}

const CATCH_ALL_ALLOWLIST = new Set(['0.0.0.0/0', '::/0']);

function ipAllowlistSatisfied(requireNonEmpty: boolean, allowlist: readonly string[] | null | undefined): boolean {
  if (!requireNonEmpty) return true;
  return (allowlist ?? []).some((entry) => {
    const trimmed = entry.trim().toLowerCase();
    return trimmed.length > 0 && !CATCH_ALL_ALLOWLIST.has(trimmed);
  });
}

function denyKey(): never {
  throw new LiveCredentialError('API key not found', 'auth.api_key_denied');
}

function denySession(): never {
  throw new LiveCredentialError('Session not found', 'auth.session_denied');
}

export async function assertLiveCredential(port: LiveCredentialPort, input: LiveCredentialInput): Promise<OwnershipSnapshot> {
  let snapshot: OwnershipSnapshot;
  if (input.apiKeyId !== undefined) {
    const id = typeof input.apiKeyId === 'string' ? input.apiKeyId.trim() : '';
    if (!id) denyKey();
    const row = await load(() => port.getApiKey(id));
    if (!row || row.id !== id || row.userId !== input.userId) denyKey();
    if (row.revoked) {
      throw new LiveCredentialError('API key is revoked', 'auth.api_key_revoked');
    }
    if (row.requireSignature === true && input.signedMint !== true) {
      throw new LiveCredentialError('API key requires a signed request', 'auth.signature_required');
    }
    if (!ipAllowlistSatisfied(row.requireNonEmptyIpAllowlist === true, row.ipAllowlist)) {
      throw new LiveCredentialError('API key requires a non-empty IP allowlist', 'auth.ip_allowlist_required');
    }
    if (!apiKeyIpAllowed(row.ipAllowlist ?? [], input.callerIp)) {
      throw new LiveCredentialError('Caller IP is not on the API key', 'auth.ip_not_allowed');
    }
    if (!apiKeyOriginAllowed(row.originAllowlist ?? [], input.requestOrigin)) {
      throw new LiveCredentialError('API key is not allowed from this origin', 'auth.domain_not_allowed');
    }
    if (!apiKeyProductAllowed(row.productAllowlist ?? [], STREAM_PRODUCT)) {
      throw new LiveCredentialError('API key is not allowed for this product', 'auth.product_not_allowed');
    }
    try {
      assertKeyNotExpired(row.expiresAt, input.now === undefined ? new Date() : input.now);
    } catch (err) {
      if (err instanceof KeyExpiresError) {
        throw new LiveCredentialError(err.message, err.code);
      }
      throw err;
    }
    try {
      assertApiKeyAccount(row.accountId, input.accountId);
    } catch (err) {
      if (err instanceof KeyAccountError) {
        throw new LiveCredentialError(err.message, err.code);
      }
      throw err;
    }
    snapshot = { id: row.id, userId: row.userId, revoked: false };
  } else {
    const id = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
    if (!id) denySession();
    const row = await load(() => port.getSession(id));
    if (!row || row.id !== id || row.userId !== input.userId) denySession();
    if (row.revoked) {
      throw new LiveCredentialError('Session is revoked', 'auth.session_revoked');
    }
    snapshot = { id: row.id, userId: row.userId, revoked: false };
    const passkey = port.sessionPasskey;
    const identityUrl = typeof passkey?.identityUrl === 'string' ? passkey.identityUrl.trim() : '';
    const identityOwnershipSecret = typeof passkey?.identityOwnershipSecret === 'string' ? passkey.identityOwnershipSecret.trim() : '';
    if (identityUrl && identityOwnershipSecret) {
      try {
        await assertIdentitySessionPasskey({
          identityUrl,
          userId: input.userId,
          identityOwnershipSecret,
          fetch: passkey?.fetch,
          s2s: passkey?.s2s,
        });
      } catch (err) {
        if (err instanceof SessionPasskeyError) {
          throw new LiveCredentialError(err.message, err.code);
        }
        throw err;
      }
    }
  }

  if (typeof port.getAccount === 'function') {
    const state = await load(() => port.getAccount!(input.userId));
    if (!state || state.userId !== input.userId) {
      throw new LiveCredentialError('Account is frozen', 'auth.account_frozen');
    }
    try {
      assertUserActive(state.status);
    } catch (err) {
      if (err instanceof UserStatusError) {
        throw new LiveCredentialError(err.message, err.code);
      }
      throw err;
    }
  }

  return snapshot;
}

export interface IdentityOwnershipClientOptions {
  readonly baseUrl: string;
  readonly headers: Record<string, string> | ((url: URL) => Record<string, string>);
  readonly fetch?: typeof globalThis.fetch;
}

function optionalBooleanFlag(body: unknown, ...keys: string[]): boolean | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  for (const key of keys) {
    if (rec[key] === true) return true;
    if (rec[key] === false) return false;
  }
  return undefined;
}

function optionalIpAllowlist(body: unknown): readonly string[] | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  const raw = rec.ipAllowlist ?? rec.ip_allowlist;
  if (!Array.isArray(raw)) return undefined;
  if (!raw.every((entry) => typeof entry === 'string')) return undefined;
  return raw;
}

function optionalOriginAllowlist(body: unknown): readonly string[] | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  const raw = rec.originAllowlist ?? rec.origin_allowlist ?? rec.domain_whitelist ?? rec.domainWhitelist;
  if (!Array.isArray(raw)) return undefined;
  if (!raw.every((entry) => typeof entry === 'string')) return undefined;
  return raw;
}

function optionalProductAllowlist(body: unknown): readonly string[] | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  const raw = rec.productAllowlist ?? rec.product_allowlist ?? rec.productScopes ?? rec.product_scopes;
  if (!Array.isArray(raw)) return undefined;
  if (!raw.every((entry) => typeof entry === 'string')) return undefined;
  return raw;
}

export function createIdentityOwnershipClient(
  options: IdentityOwnershipClientOptions,
): LiveCredentialPort & { getAccount(userId: string): Promise<AccountStatusSnapshot | null> } {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function get<T>(path: string, parse: (body: unknown) => T): Promise<T | null> {
    let response: Response;
    try {
      const target = `${baseUrl}${path}`;
      response = await fetchImpl(target, {
        headers: typeof options.headers === 'function' ? options.headers(new URL(target)) : options.headers,
      });
    } catch (err) {
      throw unavailable(err);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw unavailable();
    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      throw unavailable(err);
    }
    try {
      return parse(body);
    } catch (err) {
      throw unavailable(err);
    }
  }

  return {
    getSession(sessionId) {
      return get(`/internal/sessions/${encodeURIComponent(sessionId)}`, (body) => {
        const parsed = sessionOwnershipSchema.parse(body);
        return { id: parsed.id, userId: parsed.userId, revoked: parsed.revoked };
      });
    },
    getApiKey(keyId) {
      return get(`/internal/api-keys/${encodeURIComponent(keyId)}`, (body) => {
        const parsed = apiKeyOwnershipSchema.parse(body);
        const ipAllowlist = optionalIpAllowlist(body);
        const originAllowlist = optionalOriginAllowlist(body);
        const productAllowlist = optionalProductAllowlist(body);
        const expiresAt = optionalExpiresAt(body);
        const accountId = optionalAccountIdFromBody(body);
        const requireSignature = optionalBooleanFlag(body, 'requireSignature', 'require_signature');
        const requireNonEmptyIpAllowlist = optionalBooleanFlag(body, 'requireNonEmptyIpAllowlist', 'require_non_empty_ip_allowlist');
        return {
          id: parsed.id,
          userId: parsed.userId,
          revoked: parsed.revoked,
          ...(ipAllowlist === undefined ? {} : { ipAllowlist }),
          ...(originAllowlist === undefined ? {} : { originAllowlist }),
          ...(productAllowlist === undefined ? {} : { productAllowlist }),
          ...(expiresAt === undefined ? {} : { expiresAt }),
          ...(accountId === undefined ? {} : { accountId }),
          ...(requireSignature === undefined ? {} : { requireSignature }),
          ...(requireNonEmptyIpAllowlist === undefined ? {} : { requireNonEmptyIpAllowlist }),
        };
      });
    },
    getAccount(userId) {
      return get(`/internal/account/${encodeURIComponent(userId)}`, (body) => {
        const parsed = accountStateSchema.parse(body);
        if (parsed.userId !== userId) {
          throw new Error('account userId mismatch');
        }
        return { userId: parsed.userId, status: parsed.status };
      });
    },
  };
}
