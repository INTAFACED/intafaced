import { SERVICE_SIGNATURE_HEADER, serviceAuthHeadersForBody, verifyServiceHeaders, type ServiceBodyBindMode } from './service-auth.js';
import { inboundRawBodyOf } from './raw-body.js';
import {
  S2S_AUDIENCE_HEADER,
  S2S_BODY_HEADER,
  S2S_KID_HEADER,
  S2S_NONCE_HEADER,
  S2S_SIGNATURE_HEADER,
  S2S_TIMESTAMP_HEADER,
  type ServiceName,
  type ServiceSignedContext,
  type ServiceSigner,
  type ServiceVerifier,
} from './service-keys.js';

export type ServiceAuthMode = 'dual' | 'keypair';

export interface HttpServiceRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ServiceRequestAuth {
  service: string | null;
  scheme: 'keypair' | 'shared' | null;
  rejected: string | null;
}

export interface ServiceRequestAuthOptions {
  verifier?: ServiceVerifier | undefined;
  legacySecret?: string | undefined;
  mode?: ServiceAuthMode | undefined;
  bodyBindMode?: ServiceBodyBindMode | undefined;
}

const NONE: ServiceRequestAuth = { service: null, scheme: null, rejected: null };
const MEMO = new WeakMap<object, ServiceRequestAuth>();
const V3_HEADERS = [
  S2S_KID_HEADER,
  S2S_AUDIENCE_HEADER,
  S2S_TIMESTAMP_HEADER,
  S2S_NONCE_HEADER,
  S2S_BODY_HEADER,
  S2S_SIGNATURE_HEADER,
] as const;

export function verifyServiceRequest(req: HttpServiceRequest, options: ServiceRequestAuthOptions): ServiceRequestAuth {
  const memo = MEMO.get(req);
  if (memo) return memo;
  const result = judge(req, options);
  MEMO.set(req, result);
  return result;
}

function judge(req: HttpServiceRequest, options: ServiceRequestAuthOptions): ServiceRequestAuth {
  const rawBody = inboundRawBodyOf(req);
  if (options.verifier && V3_HEADERS.some((h) => req.headers[h] !== undefined)) {
    if (typeof req.method !== 'string' || typeof req.url !== 'string') return { service: null, scheme: null, rejected: 'malformed' };
    const outcome = options.verifier.verify({ method: req.method, url: req.url, headers: req.headers, rawBody });
    if (outcome.status === 'accepted') return { service: outcome.service, scheme: 'keypair', rejected: null };
    if (outcome.status === 'rejected') return { service: null, scheme: null, rejected: outcome.reason };
  }
  if (req.headers[SERVICE_SIGNATURE_HEADER] === undefined) return NONE;
  if ((options.mode ?? 'dual') === 'keypair') return { service: null, scheme: null, rejected: 'legacy-refused' };
  if (!options.legacySecret) return NONE;
  const legacy = verifyServiceHeaders(req.headers, options.legacySecret, { rawBody, mode: options.bodyBindMode ?? 'require' });
  return legacy.service === null
    ? { service: null, scheme: null, rejected: legacy.rejected }
    : { service: legacy.service, scheme: 'shared', rejected: null };
}

export interface S2sRequestInput {
  audience: ServiceName;
  method: string;
  url: URL;
  body?: string | undefined;
  context?: ServiceSignedContext | undefined;
}

export function s2sRequestHeaders(
  signer: ServiceSigner,
  input: S2sRequestInput,
  options: { legacySecret?: string | undefined } = {},
): Record<string, string> {
  const headers = signer.headers({
    audience: input.audience,
    method: input.method,
    url: input.url,
    body: input.body,
    context: input.context,
  });
  return options.legacySecret
    ? { ...headers, ...serviceAuthHeadersForBody(signer.service, options.legacySecret, input.body ?? '') }
    : headers;
}

export async function s2sFetch(
  signer: ServiceSigner,
  audience: ServiceName,
  url: URL,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal } = {},
  options: { legacySecret?: string | undefined; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(init.headers ?? {})) headers[name.toLowerCase()] = value;
  if (init.body !== undefined && headers['content-type'] === undefined) headers['content-type'] = 'application/json';
  const signed = s2sRequestHeaders(
    signer,
    {
      audience,
      method,
      url,
      body: init.body,
      context: {
        principal: headers['x-intafaced-principal'],
        principalSignature: headers['x-intafaced-principal-sig'],
        region: headers['x-intafaced-region'],
        contentType: headers['content-type'],
      },
    },
    { legacySecret: options.legacySecret },
  );
  return (options.fetchImpl ?? fetch)(url, { method, headers: { ...headers, ...signed }, body: init.body, signal: init.signal });
}

export interface ServiceCallSignerOptions {
  service: ServiceName;
  audience: ServiceName;
  legacySecret: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}

export interface ServiceCallRequest {
  method: string;
  url: URL;
  contentType: string;
  forwarded?: { raw: string; signature: string; region: string } | undefined;
}

export function serviceCallSigner(
  options: ServiceCallSignerOptions,
): (payload: string, request: ServiceCallRequest) => Record<string, string> {
  return (payload, request) => {
    if (!options.s2s) return serviceAuthHeadersForBody(options.service, options.legacySecret, payload);
    return s2sRequestHeaders(
      options.s2s.signer,
      {
        audience: options.audience,
        method: request.method,
        url: request.url,
        body: payload,
        context: {
          contentType: request.contentType,
          ...(request.forwarded
            ? { principal: request.forwarded.raw, principalSignature: request.forwarded.signature, region: request.forwarded.region }
            : {}),
        },
      },
      { legacySecret: options.s2s.mode === 'keypair' ? undefined : options.legacySecret },
    );
  };
}

export interface SignedJsonPosterOptions extends ServiceCallSignerOptions {
  baseUrl: string;
  path: string;
  timeoutMs?: number;
  allowStatus?: readonly number[];
  errorLabel: string;
}

export function createSignedJsonPoster(options: SignedJsonPosterOptions): (payload: Record<string, unknown>) => Promise<void> {
  const url = `${options.baseUrl.replace(/\/$/, '')}${options.path}`;
  const sign = serviceCallSigner(options);
  const timeoutMs = options.timeoutMs ?? 2_000;
  const allow = options.allowStatus ?? [];
  return async (payload) => {
    const body = JSON.stringify(payload);
    const headers = {
      'content-type': 'application/json',
      ...sign(body, { method: 'POST', url: new URL(url), contentType: 'application/json' }),
    };
    const response = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok || allow.includes(response.status)) return;
    throw new Error(`${options.errorLabel} (${response.status})`);
  };
}
