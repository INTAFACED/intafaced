import type { AuthorityRefusalCode } from './live-authority.js';
import { AUTH_ERRORS_DOCS } from './reply-envelope.js';
import { userCopy } from './user-copy.js';

export type ApiKeyRefusalCode =
  | 'edge.api_key_denied'
  | 'edge.api_key_revoked'
  | 'edge.api_key_expired'
  | 'account_frozen'
  | 'edge.request_unsigned'
  | 'edge.request_stale'
  | 'edge.request_future'
  | 'edge.request_tampered'
  | 'edge.request_replay'
  | 'edge.request_window_unset';

export interface ApiKeyRefusal {
  readonly status: 401 | 403 | 503;
  readonly code: ApiKeyRefusalCode;
  readonly intafacedCode: string;
}

export const API_KEY_DENIED: ApiKeyRefusal = { status: 401, code: 'edge.api_key_denied', intafacedCode: 'auth.api_key_denied' };
export const API_KEY_REVOKED: ApiKeyRefusal = { status: 401, code: 'edge.api_key_revoked', intafacedCode: 'auth.api_key_revoked' };
export const API_KEY_EXPIRED: ApiKeyRefusal = { status: 401, code: 'edge.api_key_expired', intafacedCode: 'auth.api_key_expired' };
export const ACCOUNT_FROZEN: ApiKeyRefusal = { status: 403, code: 'account_frozen', intafacedCode: 'auth.account_frozen' };
export const REQUEST_UNSIGNED: ApiKeyRefusal = { status: 401, code: 'edge.request_unsigned', intafacedCode: 'auth.request_unsigned' };
const REQUEST_STALE: ApiKeyRefusal = { status: 401, code: 'edge.request_stale', intafacedCode: 'auth.request_stale' };
const REQUEST_FUTURE: ApiKeyRefusal = { status: 401, code: 'edge.request_future', intafacedCode: 'auth.request_future' };
const REQUEST_TAMPERED: ApiKeyRefusal = { status: 401, code: 'edge.request_tampered', intafacedCode: 'auth.request_tampered' };
const REQUEST_REPLAY: ApiKeyRefusal = { status: 401, code: 'edge.request_replay', intafacedCode: 'auth.request_replay' };
const REQUEST_WINDOW_UNSET: ApiKeyRefusal = {
  status: 503,
  code: 'edge.request_window_unset',
  intafacedCode: 'auth.request_window_unset',
};

const IDENTITY_KEY_VERDICTS: ReadonlySet<string> = new Set([
  'auth.invalid_credentials',
  'auth.api_key_denied',
  'auth.api_key_revoked',
  'auth.api_key_expired',
  'auth.account_frozen',
  'auth.not_found',
  'auth.domain_not_allowed',
  'auth.ip_not_allowed',
  'auth.ip_allowlist_required',
  'auth.product_outside',
  'auth.account_required',
  'auth.account_mismatch',
  'auth.account_denied',
  'auth.account_revoked',
  'auth.sub_account_denied',
  'auth.request_unsigned',
  'auth.request_stale',
  'auth.request_tampered',
  'auth.request_replay',
  'auth.request_future',
  'auth.request_window_unset',
]);

export function isIdentityKeyVerdict(code: string): boolean {
  return IDENTITY_KEY_VERDICTS.has(code);
}

export function apiKeyRefusalFromIdentityCode(code: string | undefined): ApiKeyRefusal {
  switch (code) {
    case 'auth.api_key_revoked':
      return API_KEY_REVOKED;
    case 'auth.api_key_expired':
      return API_KEY_EXPIRED;
    case 'auth.account_frozen':
      return ACCOUNT_FROZEN;
    case 'auth.request_unsigned':
      return REQUEST_UNSIGNED;
    case 'auth.request_stale':
      return REQUEST_STALE;
    case 'auth.request_future':
      return REQUEST_FUTURE;
    case 'auth.request_tampered':
      return REQUEST_TAMPERED;
    case 'auth.request_replay':
      return REQUEST_REPLAY;
    case 'auth.request_window_unset':
      return REQUEST_WINDOW_UNSET;
    default:
      return API_KEY_DENIED;
  }
}

export function apiKeyRefusalFromAuthorityCode(code: AuthorityRefusalCode | undefined): ApiKeyRefusal {
  switch (code) {
    case 'auth.account_frozen':
      return ACCOUNT_FROZEN;
    case 'auth.credential_revoked':
    case 'auth.api_key_revoked':
      return API_KEY_REVOKED;
    case 'auth.credential_expired':
      return API_KEY_EXPIRED;
    default:
      return API_KEY_DENIED;
  }
}

export function identityErrorCode(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return undefined;
  const shape = ((error as { json?: unknown }).json ?? error) as { data?: unknown };
  const data = shape.data;
  if (!data || typeof data !== 'object') return undefined;
  const direct = (data as { intafacedCode?: unknown }).intafacedCode;
  if (typeof direct === 'string') return direct;
  const cause = (data as { cause?: unknown }).cause;
  const nested = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  return typeof nested === 'string' ? nested : undefined;
}

export function apiKeyRefusalBody(refusal: ApiKeyRefusal): Record<string, unknown> {
  const copy = userCopy(refusal.code);
  return {
    code: refusal.code,
    message: copy,
    error: copy,
    intafacedCode: refusal.intafacedCode,
    docs: `${AUTH_ERRORS_DOCS}#${refusal.code}`,
  };
}

const API_KEY_SHAPE = /^ifc_[A-Za-z0-9_-]+$/;
const HEX_64 = /^[0-9a-f]{64}$/i;

export function apiKeyShapeOk(key: string): boolean {
  return key.length >= 8 && key.length <= 200 && API_KEY_SHAPE.test(key);
}

const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function presentedScopeShapeOk(accountId: string | undefined, product: string | undefined): boolean {
  if (accountId !== undefined && !GUID.test(accountId)) return false;
  if (product !== undefined && (product.length < 1 || product.length > 64)) return false;
  return true;
}

export function requestSignShapeOk(material: {
  readonly method: string;
  readonly path: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly bodyHash: string;
  readonly signature: string;
}): boolean {
  return (
    material.method.length >= 1 &&
    material.method.length <= 16 &&
    material.path.length >= 1 &&
    material.path.length <= 2048 &&
    material.timestamp.length >= 1 &&
    material.timestamp.length <= 32 &&
    material.nonce.length >= 8 &&
    material.nonce.length <= 128 &&
    HEX_64.test(material.bodyHash) &&
    HEX_64.test(material.signature)
  );
}
