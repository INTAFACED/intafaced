import { keyRateLimitSchema, type KeyRateLimit } from '@intafaced/contracts/api-rate-limits';
import { parseApiVersion, type ApiVersion } from '@intafaced/contracts/api-versions';
import { AuthError, verifyAccessToken, type Principal, type TokenConfig } from '@intafaced/auth';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';
import { forwardedPrincipalHeaders } from './forward-principal-signature.js';
import { normalizeIp } from './request-client-ip.js';
import { assertKeyNotExpired, optionalExpiresAtFromExchange, KeyExpiresError } from './api-key-expires.js';
import {
  assertApiKeyAccount,
  optionalAccountIdFromExchange,
  requestAccountId,
  KeyAccountError,
  subAccountKeyRouteAllowed,
} from './api-key-account.js';
import { assertUserNotFrozen, optionalUserStatusFromExchange, KeyUserStatusError } from './api-key-user-status.js';
import { assertApiKeyOrigin, optionalOriginAllowlistFromExchange, KeyOriginError } from './api-key-origin.js';
import { assertApiKeyIp, optionalIpAllowlistFromExchange, KeyIpError } from './api-key-ip.js';
import { hashBody, ipAllowlistSatisfied, optionalFlag, readRequestSignHeaders, type RequestSignMaterial } from './api-key-request-sign.js';
import { assertApiKeyProduct, optionalProductScopesFromExchange, requestProduct, KeyProductError } from './api-key-product.js';
import { readEdgeAuthority } from './live-authority.js';
import {
  ACCOUNT_FROZEN,
  API_KEY_DENIED,
  API_KEY_EXPIRED,
  apiKeyRefusalFromAuthorityCode,
  apiKeyRefusalFromIdentityCode,
  apiKeyShapeOk,
  identityErrorCode,
  isIdentityKeyVerdict,
  presentedScopeShapeOk,
  REQUEST_UNSIGNED,
  requestSignShapeOk,
  type ApiKeyRefusal,
} from './api-key-refusal.js';

const RESERVED_HEADER_PREFIX = 'x-intafaced-';

export interface ExchangeResult {
  headers: Record<string, string>;
  principal: Principal | null;
  rejected: 'malformed' | 'expired' | 'invalid' | 'unavailable' | null;
  apiKeyRefusal?: ApiKeyRefusal;
  keyRateLimit?: KeyRateLimit | null;
  apiVersionDefault?: ApiVersion | null;
}

export interface ExchangeOptions {
  tokens: TokenConfig;
  edgeSecret?: string | undefined;
  ed25519?: { privateKey: string; maxLifetimeSeconds: number };
  region: string;
  identityUrl?: string;
  clientIp?: string | null;
  fetch?: typeof globalThis.fetch;
  resolvedProduct?: string;
  authorityTimeoutMs?: number;
  authorityPositiveCacheMs?: number;
  identityOwnershipSecret?: string;
  s2s: EdgeS2s | undefined;
  request?: { method: string; path: string; body?: Buffer | string | Uint8Array | null };
}

const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'x-forwarded-origin',
  'x-forwarded-for',
  'x-real-ip',
]);

function requestOrigin(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers.origin ?? headers.Origin;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function stripReserved(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower.startsWith(RESERVED_HEADER_PREFIX)) continue;
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    if (lower === 'authorization') continue;
    if (value === undefined) continue;
    out[lower] = Array.isArray(value) ? (value[0] ?? '') : value;
  }
  return out;
}

function bearerFrom(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

export function looksLikeApiKey(token: string): boolean {
  return token.startsWith('ifc_') && !token.includes('.');
}

export interface ApiKeyExchanged {
  accessToken: string;
  expiresAt?: Date;
  accountId?: string;
  status?: string;
  originAllowlist?: string[];
  ipAllowlist?: string[];
  productScopes?: string[];
  requireSignature?: boolean;
  requireNonEmptyIpAllowlist?: boolean;
  rateLimit: KeyRateLimit | null;
  apiVersionDefault: ApiVersion | null;
}

export type ApiKeyExchangeOutcome =
  | { readonly kind: 'opened'; readonly exchanged: ApiKeyExchanged }
  | { readonly kind: 'refused'; readonly identityCode: string }
  | { readonly kind: 'unavailable' };

function identityUnavailable(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

async function exchangeApiKeyOutcome(
  key: string,
  identityUrl: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
  origin?: string | null,
  clientIp?: string | null,
  accountId?: string | null,
  product?: string | null,
  requestSign?: RequestSignMaterial,
  identityOwnershipSecret?: string,
  s2s: EdgeS2s | undefined = undefined,
): Promise<ApiKeyExchangeOutcome> {
  const base = identityUrl.replace(/\/$/, '');
  const presented = typeof accountId === 'string' && accountId.trim().length > 0 ? accountId.trim() : undefined;
  const namedProduct = typeof product === 'string' && product.trim().length > 0 ? product.trim() : undefined;
  const path = presented ? '/trpc/exchangeApiKeyForAccount' : namedProduct ? '/trpc/exchangeApiKeyForProduct' : '/trpc/apiKeys.exchange';
  const attest = Boolean(requestSign && identityOwnershipSecret);
  const request = attest ? { request: requestSign } : {};
  const payload = presented
    ? { key, accountId: presented, ...request }
    : namedProduct
      ? { key, product: namedProduct, ...request }
      : { key, ...request };
  const payloadText = JSON.stringify(payload);
  const target = `${base}${path}`;
  let response: Response;
  try {
    response = await fetchFn(target, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(origin ? { origin } : {}),
        ...(clientIp ? { 'x-forwarded-for': clientIp, 'x-real-ip': clientIp } : {}),
        ...(namedProduct ? { 'x-product': namedProduct } : {}),
        ...(attest
          ? identityCallHeaders(identityOwnershipSecret!, s2s, {
              method: 'POST',
              target,
              body: payloadText,
              contentType: 'application/json',
            })
          : {}),
      },
      body: payloadText,
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return { kind: 'unavailable' };
  }
  if (!response.ok) {
    if (identityUnavailable(response.status)) return { kind: 'unavailable' };
    let refusal: unknown;
    try {
      refusal = await response.json();
    } catch {
      refusal = undefined;
    }
    const identityCode = identityErrorCode(refusal);
    return identityCode !== undefined && isIdentityKeyVerdict(identityCode) ? { kind: 'refused', identityCode } : { kind: 'unavailable' };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: 'unavailable' };
  }

  const envelope = body as {
    result?: { data?: { json?: { accessToken?: string }; accessToken?: string } };
    accessToken?: string;
  };
  const accessToken = envelope.result?.data?.json?.accessToken ?? envelope.result?.data?.accessToken ?? envelope.accessToken;
  if (typeof accessToken !== 'string' || accessToken.length === 0) return { kind: 'unavailable' };
  const expiresAt = optionalExpiresAtFromExchange(body);
  const boundAccountId = optionalAccountIdFromExchange(body);
  const status = optionalUserStatusFromExchange(body);
  const originAllowlist = optionalOriginAllowlistFromExchange(body);
  const ipAllowlist = optionalIpAllowlistFromExchange(body);
  const productScopes = optionalProductScopesFromExchange(body);
  const data = envelope.result?.data?.json ?? envelope.result?.data ?? body;
  const exchanged: ApiKeyExchanged = {
    accessToken,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(boundAccountId === undefined ? {} : { accountId: boundAccountId }),
    ...(status === undefined ? {} : { status }),
    ...(originAllowlist === undefined ? {} : { originAllowlist }),
    ...(ipAllowlist === undefined ? {} : { ipAllowlist }),
    ...(productScopes === undefined ? {} : { productScopes }),
    ...(optionalFlag(data, 'requireSignature', 'require_signature') ? { requireSignature: true } : {}),
    ...(optionalFlag(data, 'requireNonEmptyIpAllowlist', 'require_non_empty_ip_allowlist') ? { requireNonEmptyIpAllowlist: true } : {}),
    rateLimit: rateLimitFromExchange(data),
    apiVersionDefault: apiVersionDefaultFromExchange(data),
  };
  return { kind: 'opened', exchanged };
}

export async function exchangePrincipal(
  headers: Record<string, string | string[] | undefined>,
  options: ExchangeOptions,
  now: Date = new Date(),
): Promise<ExchangeResult> {
  const forward = stripReserved(headers);
  forward['x-intafaced-region'] = options.region;

  const origin = requestOrigin(headers);
  if (origin) {
    forward.origin = origin;
    forward['x-forwarded-origin'] = origin;
  }

  const clientIp = normalizeIp(options.clientIp);
  if (clientIp) {
    forward['x-forwarded-for'] = clientIp;
    forward['x-real-ip'] = clientIp;
    forward['x-intafaced-client-ip'] = clientIp;
  }

  let token = bearerFrom(headers);
  if (!token) return { headers: forward, principal: null, rejected: null };
  let keyRateLimit: KeyRateLimit | null | undefined;
  let apiVersionDefault: ApiVersion | null | undefined;
  const presentedApiKey = looksLikeApiKey(token);

  if (presentedApiKey) {
    const refuse = (refusal: ApiKeyRefusal, rejected: 'expired' | 'invalid' = 'invalid'): ExchangeResult => ({
      headers: forward,
      principal: null,
      rejected,
      apiKeyRefusal: refusal,
    });
    if (!options.identityUrl) {
      return { headers: forward, principal: null, rejected: 'unavailable' };
    }
    const presentedAccountId = requestAccountId(headers);
    const presentedProduct = options.resolvedProduct ?? requestProduct(headers);
    const signHeaders = readRequestSignHeaders(headers);
    const requestSign: RequestSignMaterial | undefined =
      options.request && signHeaders.timestamp && signHeaders.nonce && signHeaders.signature
        ? {
            method: options.request.method,
            path: options.request.path,
            timestamp: signHeaders.timestamp,
            nonce: signHeaders.nonce,
            bodyHash: hashBody(options.request.body),
            signature: signHeaders.signature,
          }
        : undefined;
    if (
      !apiKeyShapeOk(token) ||
      !presentedScopeShapeOk(presentedAccountId, options.resolvedProduct === undefined ? presentedProduct : undefined) ||
      (requestSign && options.identityOwnershipSecret && !requestSignShapeOk(requestSign))
    ) {
      return refuse(API_KEY_DENIED);
    }
    const outcome = await exchangeApiKeyOutcome(
      token,
      options.identityUrl,
      options.fetch,
      origin,
      clientIp,
      presentedAccountId,
      presentedProduct,
      requestSign,
      options.identityOwnershipSecret,
      options.s2s,
    );
    if (outcome.kind === 'unavailable') {
      return { headers: forward, principal: null, rejected: 'unavailable' };
    }
    if (outcome.kind === 'refused') {
      const refusal = apiKeyRefusalFromIdentityCode(outcome.identityCode);
      return refuse(refusal, refusal === API_KEY_EXPIRED ? 'expired' : 'invalid');
    }
    const exchanged = outcome.exchanged;
    if (exchanged.requireSignature && !requestSign) {
      return refuse(REQUEST_UNSIGNED);
    }
    if (!ipAllowlistSatisfied(exchanged.requireNonEmptyIpAllowlist === true, exchanged.ipAllowlist)) {
      return refuse(API_KEY_DENIED);
    }
    try {
      assertKeyNotExpired(exchanged.expiresAt, now);
      assertApiKeyAccount(exchanged.accountId, presentedAccountId);
      assertUserNotFrozen(exchanged.status);
      assertApiKeyOrigin(exchanged.originAllowlist, origin);
      assertApiKeyIp(exchanged.ipAllowlist, clientIp);
      assertApiKeyProduct(exchanged.productScopes, presentedProduct);
    } catch (err) {
      if (err instanceof KeyExpiresError) {
        return err.code === 'auth.api_key_expired' ? refuse(API_KEY_EXPIRED, 'expired') : refuse(API_KEY_DENIED);
      }
      if (err instanceof KeyUserStatusError) {
        return refuse(ACCOUNT_FROZEN);
      }
      if (err instanceof KeyAccountError || err instanceof KeyOriginError || err instanceof KeyIpError || err instanceof KeyProductError) {
        return refuse(API_KEY_DENIED);
      }
      throw err;
    }
    token = exchanged.accessToken;
    keyRateLimit = exchanged.rateLimit;
    apiVersionDefault = exchanged.apiVersionDefault;
  }

  const keyRefused = presentedApiKey ? { apiKeyRefusal: API_KEY_DENIED } : {};

  let principal: Principal;
  try {
    principal = await verifyAccessToken(token, options.tokens);
  } catch (err) {
    const code = err instanceof AuthError ? err.code : 'token.invalid';
    const rejected = code === 'token.expired' ? 'expired' : code === 'token.malformed' ? 'malformed' : 'invalid';
    return { headers: forward, principal: null, rejected, ...keyRefused };
  }

  if (principal.expiresAt.getTime() <= now.getTime()) {
    return { headers: forward, principal: null, rejected: 'expired', ...keyRefused };
  }

  if (
    (presentedApiKey || principal.kid !== undefined) &&
    principal.sub_account !== undefined &&
    !subAccountKeyRouteAllowed(options.request)
  ) {
    return { headers: forward, principal: null, rejected: 'invalid', apiKeyRefusal: API_KEY_DENIED };
  }

  const read = await readEdgeAuthority(principal, {
    ...options,
    timeoutMs: options.authorityTimeoutMs,
    positiveCacheMs: options.authorityPositiveCacheMs,
    clientIp,
    origin,
    accountId: requestAccountId(headers),
    product: options.resolvedProduct ?? requestProduct(headers),
    apiKeyBearerSatisfied: presentedApiKey,
  });
  if (read.status === 'unavailable') return { headers: forward, principal: null, rejected: 'unavailable' };
  if (read.status !== 'eligible') {
    const named = presentedApiKey ? { apiKeyRefusal: apiKeyRefusalFromAuthorityCode(read.code) } : {};
    return { headers: forward, principal: null, rejected: 'invalid', ...named };
  }
  const authority = read.proof;
  principal = { ...principal, tier: authority.account.kycTier };

  Object.assign(
    forward,
    forwardedPrincipalHeaders(principal, { edgeSecret: options.edgeSecret, ed25519: options.ed25519, region: options.region, now }),
  );

  return {
    headers: forward,
    principal,
    rejected: null,
    ...(keyRateLimit === undefined ? {} : { keyRateLimit }),
    ...(apiVersionDefault === undefined ? {} : { apiVersionDefault }),
  };
}

function apiVersionDefaultFromExchange(data: unknown): ApiVersion | null {
  if (!data || typeof data !== 'object' || !('apiVersionDefault' in data)) return null;
  return parseApiVersion(data.apiVersionDefault);
}

function rateLimitFromExchange(data: unknown): KeyRateLimit | null {
  if (!data || typeof data !== 'object') return null;
  const parsed = keyRateLimitSchema.safeParse((data as { rateLimit?: unknown }).rateLimit);
  return parsed.success ? parsed.data : null;
}
