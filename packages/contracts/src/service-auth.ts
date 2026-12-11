import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { TRPCError } from '@trpc/server';

export const SERVICE_HEADER = 'x-intafaced-service';
export const SERVICE_TIMESTAMP_HEADER = 'x-intafaced-service-ts';
export const SERVICE_SIGNATURE_HEADER = 'x-intafaced-service-sig';

export const SERVICE_BODY_DIGEST_HEADER = 'x-intafaced-service-body';

export const SERVICE_CALL_MAX_SKEW_SECONDS = 300;

const MIN_SECRET_LENGTH = 32;

export type ServiceAuthScheme = 'v1' | 'v2';

export const SERVICE_BODY_BIND_MODES = ['accept-both', 'require'] as const;
export type ServiceBodyBindMode = (typeof SERVICE_BODY_BIND_MODES)[number];

export const DEFAULT_SERVICE_BODY_BIND_MODE: ServiceBodyBindMode = 'accept-both';

const EMPTY_BODY = Buffer.alloc(0);

const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

export class ServiceAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceAuthError';
  }
}

function assertSecret(secret: string, context: string): void {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new ServiceAuthError(
      `${context}: INTERNAL_SERVICE_SECRET must be at least ${MIN_SECRET_LENGTH} characters. ` +
        'Without it, service-to-service calls are unauthenticated and `ledger.post` accepts anyone (§2).',
    );
  }
}

const EMPTY_BODY_DIGEST = createHash('sha256').update(EMPTY_BODY).digest('hex');

export function serviceBodyDigest(body?: string | Buffer | null): string {
  if (!body || body.length === 0) return EMPTY_BODY_DIGEST;
  const hash = createHash('sha256');
  if (typeof body === 'string') hash.update(body, 'utf8');
  else hash.update(body);
  return hash.digest('hex');
}

export function lengthPrefixed(value: string): string {
  return `${Buffer.byteLength(value, 'utf8')}:${value}\n`;
}

const V2_DOMAIN = 'intafaced-s2s-v2';

export function serviceCallPreimage(service: string, timestamp: number, bodyDigest: string): string {
  return `${V2_DOMAIN}\n${lengthPrefixed(service)}${lengthPrefixed(String(timestamp))}${lengthPrefixed(bodyDigest)}`;
}

export function signServiceCall(service: string, secret: string, timestamp: number): string {
  assertSecret(secret, 'signServiceCall');
  return createHmac('sha256', secret).update(`${service}\n${timestamp}`, 'utf8').digest('hex');
}

export function signServiceCallWithBody(service: string, secret: string, timestamp: number, bodyDigest: string): string {
  assertSecret(secret, 'signServiceCallWithBody');
  return createHmac('sha256', secret)
    .update(serviceCallPreimage(service, timestamp, bodyDigest), 'utf8')
    .digest('hex');
}

export interface ServiceAuthHeaderOptions {
  now?: Date | undefined;
}

export function serviceAuthHeaders(service: string, secret: string, options: ServiceAuthHeaderOptions = {}): Record<string, string> {
  const timestamp = Math.floor((options.now ?? new Date()).getTime() / 1000);
  return {
    [SERVICE_HEADER]: service,
    [SERVICE_TIMESTAMP_HEADER]: String(timestamp),
    [SERVICE_SIGNATURE_HEADER]: signServiceCall(service, secret, timestamp),
  };
}

export function serviceAuthHeadersForBody(
  service: string,
  secret: string,
  body: string | Buffer,
  options: ServiceAuthHeaderOptions = {},
): Record<string, string> {
  const timestamp = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const digest = serviceBodyDigest(body);
  return {
    [SERVICE_HEADER]: service,
    [SERVICE_TIMESTAMP_HEADER]: String(timestamp),
    [SERVICE_BODY_DIGEST_HEADER]: digest,
    [SERVICE_SIGNATURE_HEADER]: signServiceCallWithBody(service, secret, timestamp, digest),
  };
}

export type ServiceRawBody = { retained: true; bytes: Buffer } | { retained: false; unread?: true };

export interface ServiceVerifyOptions {
  bodyDigest?: string | undefined;
  rawBody?: ServiceRawBody | undefined;
  mode?: ServiceBodyBindMode | undefined;
  now?: Date | undefined;
}

export type ServiceRejectReason =
  | 'missing'
  | 'bad-signature'
  | 'stale'
  | 'body-mismatch'
  | 'missing-body-digest'
  | 'body-unavailable';

export interface ServiceVerifyResult {
  service: string | null;
  rejected: ServiceRejectReason | null;
  scheme: ServiceAuthScheme | null;
}

const HEX_RE = /^[0-9a-f]+$/;

function hexEquals(actual: string, expected: string): boolean {
  if (actual.length !== expected.length) return false;
  if (!HEX_RE.test(actual)) return false;
  return timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

export function verifyServiceCall(
  service: string | undefined,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string,
  options: ServiceVerifyOptions = {},
): ServiceVerifyResult {
  const mode = options.mode ?? DEFAULT_SERVICE_BODY_BIND_MODE;
  const now = options.now ?? new Date();
  const rawBody: ServiceRawBody = options.rawBody ?? { retained: false };
  const { bodyDigest } = options;

  const reject = (rejected: ServiceRejectReason): ServiceVerifyResult => ({ service: null, rejected, scheme: null });

  if (!service || !timestamp || !signature) return reject('missing');

  const ts = Number(timestamp);
  if (!Number.isInteger(ts)) return reject('missing');

  const skew = Math.abs(Math.floor(now.getTime() / 1000) - ts);
  if (skew > SERVICE_CALL_MAX_SKEW_SECONDS) return reject('stale');

  const scheme: ServiceAuthScheme = bodyDigest === undefined ? 'v1' : 'v2';

  if (bodyDigest !== undefined && !DIGEST_PATTERN.test(bodyDigest)) return reject('bad-signature');

  const expected =
    bodyDigest === undefined ? signServiceCall(service, secret, ts) : signServiceCallWithBody(service, secret, ts, bodyDigest);

  if (!hexEquals(signature, expected)) return reject('bad-signature');

  if (bodyDigest === undefined) {
    return mode === 'require' ? reject('missing-body-digest') : { service, rejected: null, scheme };
  }

  if (!rawBody.retained) {
    if (rawBody.unread) return reject('body-unavailable');
    return mode === 'require' ? reject('body-unavailable') : { service, rejected: null, scheme };
  }

  if (!hexEquals(serviceBodyDigest(rawBody.bytes), bodyDigest)) return reject('body-mismatch');

  return { service, rejected: null, scheme };
}

export function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function verifyServiceHeaders(
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  options: ServiceVerifyOptions = {},
): ServiceVerifyResult {
  return verifyServiceCall(
    headerValue(headers, SERVICE_HEADER),
    headerValue(headers, SERVICE_TIMESTAMP_HEADER),
    headerValue(headers, SERVICE_SIGNATURE_HEADER),
    secret,
    { ...options, bodyDigest: options.bodyDigest ?? headerValue(headers, SERVICE_BODY_DIGEST_HEADER) },
  );
}

export function requireServiceCaller(service: string | null): asserts service is string {
  if (!service) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'This procedure is callable only by another INTAFACED service with valid service credentials (§2)',
    });
  }
}
