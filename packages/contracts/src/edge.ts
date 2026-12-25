import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import { z } from 'zod';
import { accessClaimsSchema, type Principal } from '@intafaced/auth';
import { EdgePostureError, isProductionPosture } from '@intafaced/config';
import type { Context } from './trpc.js';
import { inboundRawBodyOf } from './raw-body.js';
import { verifyServiceHeaders, type ServiceBodyBindMode } from './service-auth.js';
import { verifyServiceRequest, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceVerifier } from './service-keys.js';

const EDGE_CONTEXT_BODY_BIND_MODE: ServiceBodyBindMode = 'require';

export const EDGE_PRINCIPAL_HEADER = 'x-intafaced-principal';
export const EDGE_SIGNATURE_HEADER = 'x-intafaced-principal-sig';

export const principalHeaderSchema = accessClaimsSchema.extend({
  userId: z.string().guid(),
  expiresAt: z.string().datetime(),
  iat: z.number().int().positive().optional(),
});

export type PrincipalHeader = z.infer<typeof principalHeaderSchema>;

function buildPrincipalWire(principal: Principal): PrincipalHeader {
  return {
    sub: principal.sub,
    scopes: [...principal.scopes],
    tier: principal.tier,
    ...(principal.trd === true ? { trd: true } : {}),
    mfa: principal.mfa,
    sid: principal.sid,
    userId: principal.userId,
    expiresAt: principal.expiresAt.toISOString(),
    ...(principal.fam ? { fam: principal.fam } : {}),
    ...(principal.dev ? { dev: principal.dev } : {}),
    ...(principal.sub_account ? { sub_account: principal.sub_account } : {}),
    ...(principal.kid ? { kid: principal.kid } : {}),
    ...(principal.key_env ? { key_env: principal.key_env } : {}),
    ...(principal.stp && principal.stp.length > 0 ? { stp: [...principal.stp] } : {}),
  };
}

export function encodePrincipal(principal: Principal): string {
  return JSON.stringify(buildPrincipalWire(principal));
}

export function signPrincipalHeader(raw: string, secret: string, region = 'XX'): string {
  return createHmac('sha256', secret).update(`${raw}\nregion=${region}`, 'utf8').digest('hex');
}

export interface EdgePrincipalLimits {
  readonly maxLifetimeSeconds: number;
  readonly clockSkewSeconds: number;
}

export const EDGE_PRINCIPAL_LIMITS_REQUIRED = 'EDGE_PRINCIPAL_LIMITS_REQUIRED';
export const EDGE_PRINCIPAL_LIMITS_INVALID = 'EDGE_PRINCIPAL_LIMITS_INVALID';

const isPositiveInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

export function assertEdgePrincipalLimits(limits: Partial<EdgePrincipalLimits> | undefined): asserts limits is EdgePrincipalLimits {
  if (limits === undefined || limits === null || limits.maxLifetimeSeconds === undefined || limits.clockSkewSeconds === undefined) {
    throw new EdgeTrustError(
      'Forwarded-principal maxLifetimeSeconds and clockSkewSeconds are required configuration and have no default.',
      EDGE_PRINCIPAL_LIMITS_REQUIRED,
    );
  }
  if (!isPositiveInt(limits.maxLifetimeSeconds) || !isPositiveInt(limits.clockSkewSeconds)) {
    throw new EdgeTrustError(
      'Forwarded-principal maxLifetimeSeconds and clockSkewSeconds must be positive integers (seconds).',
      EDGE_PRINCIPAL_LIMITS_INVALID,
    );
  }
}

function limitsOk(limits: Partial<EdgePrincipalLimits> | undefined): limits is EdgePrincipalLimits {
  try {
    assertEdgePrincipalLimits(limits);
    return true;
  } catch {
    return false;
  }
}
const ED25519_PREFIX = 'ed25519:';
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const PUBLIC_KEY_CACHE_MAX = 64;
const PRIVATE_KEY_CACHE_MAX = 32;
const publicKeyCache = new Map<string, KeyObject>();
const privateKeyCache = new Map<string, KeyObject>();

function principalPreimage(raw: string, region: string): Buffer {
  return Buffer.from(`intafaced-principal-v2\n${raw}\nregion=${region}`, 'utf8');
}

export function edgePrincipalPublicKey(publicKey: string): KeyObject {
  const cached = publicKeyCache.get(publicKey);
  if (cached) return cached;
  const raw = Buffer.from(publicKey, 'base64url');
  if (raw.length !== 32 || raw.toString('base64url') !== publicKey) {
    throw new EdgeTrustError('EDGE_PRINCIPAL_PUBLIC_KEY must be a raw 32-byte Ed25519 public key, base64url');
  }
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  if (publicKeyCache.size >= PUBLIC_KEY_CACHE_MAX) {
    const oldest = publicKeyCache.keys().next().value;
    if (oldest !== undefined) publicKeyCache.delete(oldest);
  }
  publicKeyCache.set(publicKey, key);
  return key;
}

export function generateEdgePrincipalKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return {
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    publicKey: Buffer.from(spki.subarray(spki.length - 32)).toString('base64url'),
  };
}

export function signPrincipalHeaderEd25519(raw: string, privateKey: string, region = 'XX'): string {
  let key = privateKeyCache.get(privateKey);
  if (!key) {
    key = createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' });
    if (privateKeyCache.size >= PRIVATE_KEY_CACHE_MAX) {
      const oldest = privateKeyCache.keys().next().value;
      if (oldest !== undefined) privateKeyCache.delete(oldest);
    }
    privateKeyCache.set(privateKey, key);
  }
  return ED25519_PREFIX + cryptoSign(null, principalPreimage(raw, region), key).toString('base64url');
}

export function encodeForwardedPrincipal(principal: Principal, maxLifetimeSeconds: number, now: Date = new Date()): string {
  assertEdgePrincipalLimits({ maxLifetimeSeconds, clockSkewSeconds: 1 });
  const wire = buildPrincipalWire(principal);
  const iat = Math.floor(now.getTime() / 1000);
  const cap = iat * 1000 + maxLifetimeSeconds * 1000;
  wire.iat = iat;
  wire.expiresAt = new Date(Math.min(principal.expiresAt.getTime(), cap)).toISOString();
  return JSON.stringify(wire);
}

export type EdgePrincipalTrust =
  | string
  | {
      readonly hmacSecret?: string;
      readonly publicKey?: string;
      readonly limits?: EdgePrincipalLimits;
    };

function trustOf(trust: EdgePrincipalTrust): { hmacSecret?: string; publicKey?: string; limits?: EdgePrincipalLimits } {
  return typeof trust === 'string' ? { hmacSecret: trust } : trust;
}

function ed25519Matches(raw: string, signature: string, publicKey: string, region: string): boolean {
  const body = signature.slice(ED25519_PREFIX.length);
  if (!/^[A-Za-z0-9_-]{86}$/.test(body)) return false;
  try {
    return cryptoVerify(null, principalPreimage(raw, region), edgePrincipalPublicKey(publicKey), Buffer.from(body, 'base64url'));
  } catch {
    return false;
  }
}

function signatureMatches(raw: string, signature: string, secret: string, region = 'XX'): boolean {
  const expected = signPrincipalHeader(raw, secret, region);

  if (signature.length !== expected.length) return false;
  if (!/^[0-9a-f]+$/.test(signature)) return false;

  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
}

export interface EdgeVerifyResult {
  principal: Principal | null;
  rejected: 'bad-signature' | 'malformed' | 'expired' | 'unconfigured' | null;
}

export interface EdgeLegacyVerifyResult {
  principal: Principal | null;
  rejected: 'bad-signature' | 'malformed' | 'expired' | null;
}

function verifyForwardedPrincipalInternal(input: {
  readonly raw: string | undefined;
  readonly signature: string | undefined;
  readonly trust: EdgePrincipalTrust;
  readonly now: Date;
  readonly region: string;
}): EdgeVerifyResult & { iatMs?: number } {
  const { raw, signature, trust, now, region } = input;
  if (!raw) return { principal: null, rejected: null };
  if (!signature) return { principal: null, rejected: 'bad-signature' };
  const { hmacSecret, publicKey, limits } = trustOf(trust);
  const asymmetric = signature.startsWith(ED25519_PREFIX);
  if (asymmetric) {
    if (publicKey && !limitsOk(limits)) return { principal: null, rejected: 'unconfigured' };
    if (!publicKey || !ed25519Matches(raw, signature, publicKey, region)) return { principal: null, rejected: 'bad-signature' };
  } else if (!hmacSecret || !signatureMatches(raw, signature, hmacSecret, region)) {
    return { principal: null, rejected: 'bad-signature' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { principal: null, rejected: 'malformed' };
  }

  const result = principalHeaderSchema.safeParse(parsed);
  if (!result.success) return { principal: null, rejected: 'malformed' };

  const expiresAt = new Date(result.data.expiresAt);

  if (expiresAt.getTime() <= now.getTime()) return { principal: null, rejected: 'expired' };

  let iatMs: number | undefined;
  if (asymmetric) {
    iatMs = (result.data.iat ?? 0) * 1000;
    if (!result.data.iat || iatMs > now.getTime() + limits!.clockSkewSeconds * 1000) return { principal: null, rejected: 'malformed' };
    if (expiresAt.getTime() - iatMs > limits!.maxLifetimeSeconds * 1000) return { principal: null, rejected: 'expired' };
  }

  const { expiresAt: _discard, iat: _iat, ...claims } = result.data;
  return { principal: { ...claims, expiresAt }, rejected: null, ...(iatMs === undefined ? {} : { iatMs }) };
}

export function verifyForwardedPrincipal(
  raw: string | undefined,
  signature: string | undefined,
  trust: string,
  now?: Date,
  region?: string,
): EdgeLegacyVerifyResult;
export function verifyForwardedPrincipal(
  raw: string | undefined,
  signature: string | undefined,
  trust: EdgePrincipalTrust,
  now?: Date,
  region?: string,
): EdgeVerifyResult;
export function verifyForwardedPrincipal(
  raw: string | undefined,
  signature: string | undefined,
  trust: EdgePrincipalTrust,
  now: Date = new Date(),
  region = 'XX',
): EdgeVerifyResult {
  const { principal, rejected } = verifyForwardedPrincipalInternal({ raw, signature, trust, now, region });
  return { principal, rejected };
}

export interface EdgeContextOptions {
  secret?: string;
  edgePublicKey?: string;
  principalLimits?: EdgePrincipalLimits;
  allowLegacyHmac?: boolean;
  serviceName: string;
  internalSecret?: string;
  bodyBindMode?: ServiceBodyBindMode;
  serviceVerifier?: ServiceVerifier;
  s2sMode?: ServiceAuthMode;
}

const MIN_SECRET_LENGTH = 32;

export class EdgeTrustError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
    this.name = 'EdgeTrustError';
  }
}

export interface EdgeRequest {
  headers: Record<string, string | string[] | undefined>;
  method?: string;
  url?: string;
  id?: string | number;
  body?: unknown;
}

interface VerifiedPrincipalCacheEntry {
  readonly raw: string;
  readonly sig: string;
  readonly region: string;
  readonly asymmetric: boolean;
  readonly hmacSecret: string | undefined;
  readonly publicKey: string | undefined;
  readonly maxLifetimeSeconds: number | undefined;
  readonly clockSkewSeconds: number | undefined;
  readonly iatMs: number | undefined;
  readonly principal: Principal;
}

const verifiedPrincipalByHeaders = new WeakMap<object, VerifiedPrincipalCacheEntry>();

/**
 * The last signatures that proved right. A question that many reads share comes with one signature for all of them, and checking it
 * costs more than most of the answers. A hit still compares the words, the region, the key and the time, exactly as below.
 */
const verifiedPrincipalBySignature = new Map<string, VerifiedPrincipalCacheEntry>();
const SIGNATURES_KEPT = 4_096;
function keepVerified(headersObj: object, entry: VerifiedPrincipalCacheEntry): void {
  verifiedPrincipalByHeaders.set(headersObj, entry);
  verifiedPrincipalBySignature.delete(entry.sig);
  verifiedPrincipalBySignature.set(entry.sig, entry);
  for (const oldest of verifiedPrincipalBySignature.keys()) {
    if (verifiedPrincipalBySignature.size <= SIGNATURES_KEPT) return;
    verifiedPrincipalBySignature.delete(oldest);
  }
}

function clonePrincipal(p: Principal): Principal {
  return {
    ...p,
    scopes: [...p.scopes],
    ...(p.stp ? { stp: [...p.stp] } : {}),
  };
}

function readCachedPrincipal(input: {
  readonly headersObj: object;
  readonly raw: string | undefined;
  readonly sig: string | undefined;
  readonly region: string;
  readonly trust: { hmacSecret?: string; publicKey?: string; limits?: EdgePrincipalLimits };
  readonly nowMs: number;
}): Principal | undefined {
  const { headersObj, raw, sig, region, trust, nowMs } = input;
  if (!raw || !sig) return undefined;
  const entry = verifiedPrincipalByHeaders.get(headersObj) ?? verifiedPrincipalBySignature.get(sig);
  if (
    !entry ||
    entry.raw !== raw ||
    entry.sig !== sig ||
    entry.region !== region ||
    entry.hmacSecret !== trust.hmacSecret ||
    entry.publicKey !== trust.publicKey ||
    entry.maxLifetimeSeconds !== trust.limits?.maxLifetimeSeconds ||
    entry.clockSkewSeconds !== trust.limits?.clockSkewSeconds
  ) {
    return undefined;
  }
  const expiresMs = entry.principal.expiresAt.getTime();
  if (expiresMs <= nowMs) {
    if (verifiedPrincipalBySignature.get(sig) === entry) verifiedPrincipalBySignature.delete(sig);
    return undefined;
  }
  if (entry.asymmetric) {
    if (
      entry.iatMs === undefined ||
      entry.clockSkewSeconds === undefined ||
      entry.maxLifetimeSeconds === undefined ||
      entry.iatMs > nowMs + entry.clockSkewSeconds * 1000 ||
      expiresMs - entry.iatMs > entry.maxLifetimeSeconds * 1000
    ) {
      return undefined;
    }
  }
  keepVerified(headersObj, entry);
  return clonePrincipal(entry.principal);
}

export function createEdgeContext(options: EdgeContextOptions): (req: EdgeRequest) => Context {
  if (options.edgePublicKey !== undefined) {
    try {
      edgePrincipalPublicKey(options.edgePublicKey);
    } catch {
      throw new EdgeTrustError(`${options.serviceName}: EDGE_PRINCIPAL_PUBLIC_KEY must be a raw 32-byte Ed25519 public key, base64url.`);
    }
  }
  if (options.edgePublicKey !== undefined) {
    try {
      assertEdgePrincipalLimits(options.principalLimits);
    } catch (e) {
      throw new EdgeTrustError(`${options.serviceName}: ${(e as Error).message}`, (e as EdgeTrustError).code);
    }
  }
  const hasSecret = options.secret !== undefined && options.secret.length > 0;
  if (hasSecret && options.secret!.length < MIN_SECRET_LENGTH) {
    throw new EdgeTrustError(
      `${options.serviceName}: EDGE_PRINCIPAL_SECRET must be at least ${MIN_SECRET_LENGTH} characters to mount /trpc. ` +
        'Without it the principal header is caller-controlled and every scope check is decorative (§9).',
    );
  }
  if (!hasSecret && options.edgePublicKey === undefined) {
    throw new EdgeTrustError(
      `${options.serviceName}: set EDGE_PRINCIPAL_PUBLIC_KEY (or the legacy EDGE_PRINCIPAL_SECRET, at least ${MIN_SECRET_LENGTH} characters) to mount /trpc. ` +
        'Without one the principal header is caller-controlled and every scope check is decorative (§9).',
    );
  }
  const productionPosture = isProductionPosture(process.env);
  if (options.edgePublicKey === undefined && productionPosture) {
    throw new EdgePostureError(process.env.APP_ENV ?? null);
  }
  const dropHmac = options.edgePublicKey !== undefined && (options.allowLegacyHmac === false || productionPosture);
  const trust = {
    ...(hasSecret && !dropHmac ? { hmacSecret: options.secret } : {}),
    ...(options.edgePublicKey ? { publicKey: options.edgePublicKey, limits: options.principalLimits } : {}),
  };

  if (options.internalSecret !== undefined && options.internalSecret.length < MIN_SECRET_LENGTH) {
    throw new EdgeTrustError(
      `${options.serviceName}: INTERNAL_SERVICE_SECRET must be at least ${MIN_SECRET_LENGTH} characters to mount /trpc. ` +
        'Shorter than this and the HMAC is guessable offline, at which point signing is theatre.',
    );
  }

  return (req) => {
    const header = (name: string): string | undefined => {
      const value = req.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };

    const region = header('x-intafaced-region') ?? 'XX';
    const rawPrincipal = header(EDGE_PRINCIPAL_HEADER);
    const principalSignature = header(EDGE_SIGNATURE_HEADER);
    const now = new Date();
    const cached = readCachedPrincipal({
      headersObj: req.headers,
      raw: rawPrincipal,
      sig: principalSignature,
      region,
      trust,
      nowMs: now.getTime(),
    });
    let principal: Principal | null;
    if (cached !== undefined) {
      principal = cached;
    } else {
      const verified = verifyForwardedPrincipalInternal({
        raw: rawPrincipal,
        signature: principalSignature,
        trust,
        now,
        region,
      });
      principal = verified.principal;
      if (principal && rawPrincipal && principalSignature) {
        const asymmetric = principalSignature.startsWith(ED25519_PREFIX);
        keepVerified(req.headers, {
          raw: rawPrincipal,
          sig: principalSignature,
          region,
          asymmetric,
          hmacSecret: trust.hmacSecret,
          publicKey: trust.publicKey,
          maxLifetimeSeconds: trust.limits?.maxLifetimeSeconds,
          clockSkewSeconds: trust.limits?.clockSkewSeconds,
          iatMs: verified.iatMs,
          principal: clonePrincipal(principal),
        });
      }
    }

    const traceparent = header('traceparent');

    const keyed = options.serviceVerifier
      ? verifyServiceRequest(req, {
          verifier: options.serviceVerifier,
          legacySecret: options.internalSecret,
          mode: options.s2sMode,
          bodyBindMode: options.bodyBindMode ?? EDGE_CONTEXT_BODY_BIND_MODE,
        })
      : null;
    const service = keyed
      ? keyed.service
      : options.internalSecret
        ? verifyServiceHeaders(req.headers, options.internalSecret, {
            rawBody: inboundRawBodyOf(req),
            mode: options.bodyBindMode ?? EDGE_CONTEXT_BODY_BIND_MODE,
          }).service
        : null;

    return {
      principal,
      service,
      ...(keyed?.scheme ? { serviceAuth: keyed.scheme } : {}),
      region,
      requestId: String(req.id ?? ''),
      ...(traceparent ? { traceparent } : {}),
      ...(principal && rawPrincipal && principalSignature
        ? { forwardedPrincipal: { raw: rawPrincipal, signature: principalSignature, region } }
        : {}),
    };
  };
}

export function forwardedPrincipalHeaders(ctx: Pick<Context, 'forwardedPrincipal'>): Record<string, string> {
  const forwarded = ctx.forwardedPrincipal;
  if (!forwarded) return {};
  return {
    [EDGE_PRINCIPAL_HEADER]: forwarded.raw,
    [EDGE_SIGNATURE_HEADER]: forwarded.signature,
    'x-intafaced-region': forwarded.region,
  };
}
