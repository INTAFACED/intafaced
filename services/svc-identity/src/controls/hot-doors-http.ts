import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Sql } from 'postgres';
import type { CurrentAuthorityInput, CurrentAuthorityResult, ServiceBodyBindMode, ServiceRawBody } from '@intafaced/contracts';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { S2S_KID_HEADER } from '@intafaced/contracts/service-keys';
import {
  readTradingRestriction,
  type KycCapabilitiesReader,
  type RankDiscountLookup,
  type TradingRestrictionKycPolicy,
} from '../auth/trading-restriction-door.js';
import type { IdentityS2s } from '../s2s-door.js';
import {
  authenticateCurrentAuthorityCaller,
  CURRENT_AUTHORITY_UNAUTHORIZED_JSON,
  currentAuthorityBadRequestJson,
  parseCurrentAuthorityFastInput,
} from './current-authority-door.js';

const RESTRICTION_PREFIX = '/internal/trading-restriction/';
const AUTHORITY_PATH = '/trpc/accountControls.currentAuthority';
const EMPTY_RAW_BODY: ServiceRawBody = { retained: true, bytes: Buffer.alloc(0) };
const MAX_BODY_BYTES = 1_048_576;

const RESTRICTION_CALLERS: readonly string[] = IDENTITY_TRADING_RESTRICTION.access.callers;
const RESTRICTION_401 = JSON.stringify({ error: 'service credentials required', code: 'identity.unauthenticated' });
const RESTRICTION_403 = JSON.stringify({ error: 'the trading restriction is read by svc-trade only', code: 'identity.forbidden' });
const RESTRICTION_404 = JSON.stringify({ error: 'account not found', code: 'identity.account_not_found' });
const RESTRICTION_503 = JSON.stringify({ error: 'trading restriction unavailable', code: 'identity.trading_restriction_unavailable' });
const BAD_JSON_400 = JSON.stringify({
  statusCode: 400,
  code: 'FST_ERR_CTP_INVALID_JSON_BODY',
  error: 'Bad Request',
  message: "Body is not valid JSON but content-type is set to 'application/json'",
});
const EMPTY_JSON_400 = JSON.stringify({
  statusCode: 400,
  code: 'FST_ERR_CTP_EMPTY_JSON_BODY',
  error: 'Bad Request',
  message: "Body cannot be empty when content-type is set to 'application/json'",
});
const PAYLOAD_TOO_LARGE_413 = JSON.stringify({
  statusCode: 413,
  code: 'FST_ERR_CTP_BODY_TOO_LARGE',
  error: 'Payload Too Large',
  message: 'Request body is too large',
});

export interface HotDoorsHttpOptions {
  readonly sql: Sql;
  readonly rank?: RankDiscountLookup;
  readonly kyc?: TradingRestrictionKycPolicy | undefined;
  readonly listKycCapabilities?: KycCapabilitiesReader | undefined;
  readonly readCurrentAuthority: (input: CurrentAuthorityInput) => Promise<CurrentAuthorityResult>;
  readonly internalSecret: string;
  readonly bodyBind: ServiceBodyBindMode | undefined;
  readonly privateAuthoritySecret?: string | undefined;
  readonly edgeAuthoritySecret?: string | undefined;
  readonly operationAdmissionSecrets?: Partial<Record<'svc-trade' | 'svc-pay', string>> | undefined;
  readonly s2s?: IdentityS2s | undefined;
  readonly onIncomingRequest?: ((method: string, url: string) => void) | undefined;
}

function sendJson(res: ServerResponse, status: number, body: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function announcesBody(req: IncomingMessage): boolean {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const raw = req.headers['content-length'];
  if (raw === undefined) return false;
  const len = Array.isArray(raw) ? raw.join(',') : raw;
  return !/^\s*0+\s*$/.test(len);
}

function isJsonContentType(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return false;
  const semi = raw.indexOf(';');
  const media = (semi === -1 ? raw : raw.slice(0, semi)).trim().toLowerCase();
  return media === 'application/json';
}

function hasPrototypePoison(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasPrototypePoison(item)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    if (hasPrototypePoison(Reflect.get(value, key))) return true;
  }
  return false;
}

function serviceOfEmptyGet(req: IncomingMessage, options: HotDoorsHttpOptions): string | null {
  const s2s = options.s2s;
  if (s2s && req.headers[S2S_KID_HEADER] !== undefined) {
    if (typeof req.method !== 'string' || typeof req.url !== 'string') return null;
    const outcome = s2s.verifier.verify({ method: req.method, url: req.url, headers: req.headers, rawBody: EMPTY_RAW_BODY });
    return outcome.status === 'accepted' ? outcome.service : null;
  }
  if (s2s?.mode === 'keypair') return null;
  if (!options.internalSecret) return null;
  return verifyServiceHeaders(req.headers, options.internalSecret, { rawBody: EMPTY_RAW_BODY, mode: options.bodyBind }).service;
}

async function handleTradingRestriction(req: IncomingMessage, res: ServerResponse, options: HotDoorsHttpOptions): Promise<void> {
  const url = req.url ?? '';
  const service = serviceOfEmptyGet(req, options);
  if (service === null) {
    sendJson(res, 401, RESTRICTION_401);
    return;
  }
  if (!RESTRICTION_CALLERS.includes(service)) {
    sendJson(res, 403, RESTRICTION_403);
    return;
  }
  let userId: string;
  try {
    userId = decodeURIComponent(url.slice(RESTRICTION_PREFIX.length));
  } catch {
    sendJson(res, 404, RESTRICTION_404);
    return;
  }
  try {
    const state = await readTradingRestriction(options.sql, userId, {
      rank: options.rank,
      kyc: options.kyc,
      listKycCapabilities: options.listKycCapabilities,
    });
    if (!state) {
      sendJson(res, 404, RESTRICTION_404);
      return;
    }
    sendJson(res, 200, JSON.stringify(state));
  } catch {
    sendJson(res, 503, RESTRICTION_503);
  }
}

function handleCurrentAuthority(req: IncomingMessage, res: ServerResponse, options: HotDoorsHttpOptions): void {
  const chunks: Buffer[] = [];
  let total = 0;
  let aborted = false;

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      aborted = true;
      sendJson(res, 413, PAYLOAD_TOO_LARGE_413);
      req.resume();
      return;
    }
    chunks.push(chunk);
  });

  req.on('error', () => {
    aborted = true;
  });

  req.on('end', () => {
    if (aborted) return;
    const rawBuf = chunks.length === 1 && chunks[0] ? chunks[0] : Buffer.concat(chunks, total);
    if (rawBuf.length === 0) {
      sendJson(res, 400, EMPTY_JSON_400);
      return;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBuf.toString('utf8'));
      if (hasPrototypePoison(parsedJson)) {
        sendJson(res, 400, BAD_JSON_400);
        return;
      }
    } catch {
      sendJson(res, 400, BAD_JSON_400);
      return;
    }
    const caller = authenticateCurrentAuthorityCaller(req, { retained: true, bytes: rawBuf }, options);
    if (caller === null) {
      sendJson(res, 401, CURRENT_AUTHORITY_UNAUTHORIZED_JSON);
      return;
    }
    const input = parseCurrentAuthorityFastInput(parsedJson);
    if (input === null) {
      sendJson(res, 400, currentAuthorityBadRequestJson(parsedJson));
      return;
    }
    void options
      .readCurrentAuthority(input)
      .then((data) => sendJson(res, 200, JSON.stringify({ result: { data } })))
      .catch(() => sendJson(res, 500, JSON.stringify({ error: { message: 'Internal server error', code: -32603 } })));
  });
}

export function createHotDoorsHttpInterceptor(options: HotDoorsHttpOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const url = req.url;
    if (!url) return false;
    const method = req.method;
    if (
      method === 'GET' &&
      url.startsWith(RESTRICTION_PREFIX) &&
      url.indexOf('?', RESTRICTION_PREFIX.length) === -1 &&
      url.indexOf('/', RESTRICTION_PREFIX.length) === -1 &&
      !announcesBody(req)
    ) {
      options.onIncomingRequest?.(method, url);
      void handleTradingRestriction(req, res, options);
      return true;
    }
    if (method === 'POST' && url === AUTHORITY_PATH && isJsonContentType(req.headers['content-type'])) {
      options.onIncomingRequest?.(method, url);
      handleCurrentAuthority(req, res, options);
      return true;
    }
    return false;
  };
}
