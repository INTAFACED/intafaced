import type { Principal } from '@intafaced/auth';
import type { CurrentAuthorityInput, CurrentAuthorityResult } from '@intafaced/contracts';
import { currentAuthorityInputSchema, currentAuthorityResultSchema } from '@intafaced/contracts/account-controls';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';
import { ApiKeyOwnershipUnavailableError, ApiKeyRevokedError, assertIdentityApiKeyLive } from './api-key-revoked.js';
import { assertApiKeyIp, optionalIpAllowlist } from './api-key-ip.js';
import { assertApiKeyOrigin, optionalOriginAllowlist } from './api-key-origin.js';
import { assertApiKeyProduct, optionalProductScopes } from './api-key-product.js';
import { assertApiKeyAccount, optionalAccountIdFromExchange } from './api-key-account.js';
import { assertKeyNotExpired, optionalExpiresAtFromExchange } from './api-key-expires.js';
import { ipAllowlistSatisfied, optionalFlag } from './api-key-request-sign.js';

type Eligible = Extract<CurrentAuthorityResult, { status: 'eligible' }>;
export type EdgeAuthorityOptions = {
  identityUrl?: string;
  identityOwnershipSecret?: string;
  s2s?: EdgeS2s | undefined;
  fetch?: typeof fetch;
  clientIp?: string | null;
  origin?: string | null;
  accountId?: string | null;
  product?: string | null;
  apiKeyBearerSatisfied?: boolean;
  timeoutMs?: number;
  positiveCacheMs?: number;
};

export type AuthorityRead =
  | { readonly status: 'eligible'; readonly proof: Eligible }
  | { readonly status: 'refused'; readonly code?: AuthorityRefusalCode }
  | { readonly status: 'unavailable' };

export type AuthorityRefusalCode = Extract<CurrentAuthorityResult, { status: 'denied' }>['code'] | 'auth.api_key_revoked';

const REFUSED = { status: 'refused' } as const;
const UNAVAILABLE = { status: 'unavailable' } as const;

export const AUTHORITY_POSITIVE_CACHE_MAX_MS = 1000;
const STRICT_TIMEOUT_MS = 3000;

type Shared =
  | { status: 'eligible'; proof: Eligible; metadata: unknown }
  | { status: 'refused'; code?: AuthorityRefusalCode }
  | { status: 'unavailable' };

const POSITIVE_CACHE_PRUNE_THRESHOLD = 1024;

type InFlight = { readonly promise: Promise<Shared>; readonly timeoutMs: number };

const inFlight = new Map<string, InFlight>();
const positive = new Map<string, { until: number; value: Extract<Shared, { status: 'eligible' }> }>();

export function resetEdgeAuthorityState(): void {
  inFlight.clear();
  positive.clear();
}

function cacheKey(principal: Principal, base: string): string {
  const credential = principal.kid ? `api_key:${principal.kid.toLowerCase()}` : `session:${principal.sid.toLowerCase()}`;
  return `${base}|${principal.userId.toLowerCase()}|${credential}|${principal.sub_account?.toLowerCase() ?? ''}`;
}

function pruneExpiredPositive(nowMs: number): void {
  if (positive.size <= POSITIVE_CACHE_PRUNE_THRESHOLD) return;
  for (const [k, entry] of positive) {
    if (entry.until <= nowMs) positive.delete(k);
  }
}

function awaitWithTimeout(promise: Promise<Shared>, timeoutMs: number): Promise<Shared> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<Shared>((resolve) => {
    timer = setTimeout(() => resolve(UNAVAILABLE), timeoutMs);
  });
  return Promise.race([promise, limit]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export async function readEdgeAuthority(principal: Principal, options: EdgeAuthorityOptions): Promise<AuthorityRead> {
  let base: string;
  try {
    const url = new URL(options.identityUrl ?? '');
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !options.identityOwnershipSecret?.trim() ||
      options.identityOwnershipSecret.length < 32
    )
      return REFUSED;
    base = url.href.replace(/\/+$/, '');
  } catch {
    return REFUSED;
  }
  const secret = options.identityOwnershipSecret!;
  const subject = currentAuthorityInputSchema.safeParse({
    userId: principal.userId.toLowerCase(),
    credential: principal.kid
      ? { kind: 'api_key', apiKeyId: principal.kid.toLowerCase() }
      : { kind: 'session', sessionId: principal.sid.toLowerCase() },
    ...(principal.sub_account ? { subAccountId: principal.sub_account.toLowerCase() } : {}),
  });
  if (!subject.success) return REFUSED;

  const timeoutMs = options.timeoutMs ?? STRICT_TIMEOUT_MS;
  const cacheMs = Math.max(0, Math.min(options.positiveCacheMs ?? 0, AUTHORITY_POSITIVE_CACHE_MAX_MS));
  const key = cacheKey(principal, base);

  let shared: Shared | undefined;
  const nowMs = Date.now();
  const hit = cacheMs > 0 ? positive.get(key) : undefined;
  if (hit) {
    if (hit.until > nowMs && Date.parse(hit.value.proof.leaseExpiresAt) > nowMs) shared = hit.value;
    else positive.delete(key);
  }
  if (!shared) {
    const existing = inFlight.get(key);
    if (existing && existing.timeoutMs >= timeoutMs) {
      shared = existing.timeoutMs === timeoutMs ? await existing.promise : await awaitWithTimeout(existing.promise, timeoutMs);
    } else {
      const promise = fetchShared(principal, base, secret, subject.data, timeoutMs, options.fetch, options.s2s).finally(() => {
        if (inFlight.get(key)?.promise === promise) inFlight.delete(key);
      });
      if (!existing || timeoutMs > existing.timeoutMs) {
        inFlight.set(key, { promise, timeoutMs });
      }
      shared = await promise;
    }
    if (shared.status === 'eligible' && cacheMs > 0) {
      pruneExpiredPositive(Date.now());
      positive.set(key, { until: Date.now() + cacheMs, value: shared });
    } else if (shared.status !== 'eligible') {
      positive.delete(key);
    }
  }
  if (shared.status === 'refused') return shared.code ? { status: 'refused', code: shared.code } : REFUSED;
  if (shared.status !== 'eligible') return UNAVAILABLE;

  const proof = shared.proof;
  if (Date.parse(proof.leaseExpiresAt) <= Date.now()) return UNAVAILABLE;
  if (principal.kid) {
    try {
      const metadata = shared.metadata;
      assertApiKeyIp(optionalIpAllowlist(metadata), options.clientIp);
      if (optionalFlag(metadata, 'requireSignature', 'require_signature') && options.apiKeyBearerSatisfied !== true) return REFUSED;
      if (
        !ipAllowlistSatisfied(
          optionalFlag(metadata, 'requireNonEmptyIpAllowlist', 'require_non_empty_ip_allowlist'),
          optionalIpAllowlist(metadata),
        )
      )
        return REFUSED;
      assertApiKeyOrigin(optionalOriginAllowlist(metadata), options.origin);
      assertApiKeyProduct(optionalProductScopes(metadata) ?? [], options.product);
      assertApiKeyAccount(optionalAccountIdFromExchange(metadata), options.accountId);
      assertKeyNotExpired(optionalExpiresAtFromExchange(metadata), new Date());
    } catch {
      return REFUSED;
    }
  }
  return { status: 'eligible', proof };
}

async function fetchShared(
  principal: Principal,
  base: string,
  secret: string,
  subject: CurrentAuthorityInput,
  timeoutMs: number,
  fetchImpl: typeof fetch | undefined,
  s2s: EdgeS2s | undefined,
): Promise<Shared> {
  const started = performance.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Shared>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(UNAVAILABLE);
    }, timeoutMs);
  });
  const guardedFetch: typeof fetch = (url, init) => {
    const request = {
      ...init,
      signal: controller.signal,
      redirect: 'error' as const,
      cache: 'no-store',
      headers: { ...Object.fromEntries(new Headers(init?.headers)), 'cache-control': 'no-store' },
    };
    return (fetchImpl ?? fetch)(url, request);
  };
  const call = async (): Promise<Shared> => {
    try {
      const body = JSON.stringify(subject);
      let response: Response;
      try {
        const target = `${base}/trpc/accountControls.currentAuthority`;
        response = await guardedFetch(target, {
          method: 'POST',
          body,
          headers: {
            'content-type': 'application/json',
            ...identityCallHeaders(secret, s2s, { method: 'POST', target, body, contentType: 'application/json' }),
          },
        });
      } catch {
        return UNAVAILABLE;
      }
      if (!response.ok) {
        return response.status >= 500 || response.status === 408 || response.status === 429 ? UNAVAILABLE : REFUSED;
      }
      let envelope: unknown;
      try {
        envelope = await response.json();
      } catch {
        return UNAVAILABLE;
      }
      const parsed = currentAuthorityResultSchema.safeParse((envelope as { result?: { data?: unknown } } | null)?.result?.data);
      if (!parsed.success) return UNAVAILABLE;
      if (parsed.data.status === 'denied') return { status: 'refused', code: parsed.data.code };
      if (parsed.data.status !== 'eligible') return UNAVAILABLE;
      const proof = parsed.data;
      if (JSON.stringify(proof.subject) !== body) return REFUSED;
      if (Date.parse(proof.leaseExpiresAt) <= Date.now()) return UNAVAILABLE;
      if (performance.now() - started >= timeoutMs) return UNAVAILABLE;
      let metadata: unknown;
      if (principal.kid) {
        try {
          metadata = await assertIdentityApiKeyLive({
            identityUrl: base,
            apiKeyId: principal.kid.toLowerCase(),
            userId: subject.userId,
            identityOwnershipSecret: secret,
            s2s,
            fetch: guardedFetch,
          });
        } catch (err) {
          if (err instanceof ApiKeyOwnershipUnavailableError || controller.signal.aborted) return UNAVAILABLE;
          return err instanceof ApiKeyRevokedError && err.code === 'auth.api_key_revoked'
            ? { status: 'refused', code: 'auth.api_key_revoked' }
            : REFUSED;
        }
      }
      if (performance.now() - started >= timeoutMs || Date.parse(proof.leaseExpiresAt) <= Date.now()) return UNAVAILABLE;
      return { status: 'eligible', proof, metadata };
    } catch {
      return UNAVAILABLE;
    }
  };
  try {
    return await Promise.race([call(), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
