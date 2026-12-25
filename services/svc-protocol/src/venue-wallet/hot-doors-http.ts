import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServiceAuthMode, ServiceBodyBindMode, ServiceVerifier } from '@intafaced/contracts';
import { isRecord } from '@intafaced/contracts/guards';
import { protocolVenueWalletCheckInputSchema } from '@intafaced/contracts/protocol-venue-wallet';
import { PROTOCOL_VENUE_WALLET_CHECK } from '@intafaced/contracts/protocol-wallet-procedures';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { WALLET_SESSION_UNSET, WALLET_SIGNATURE_NOT_OWNER } from '../address-book/session.js';
import {
  VENUE_CHALLENGE_USED,
  VENUE_CONNECTION_EXPIRED,
  VENUE_CONNECTION_NONE,
  VENUE_CONNECTION_TTL_UNSET,
  VenueConnectionRefusedError,
  WALLET_SANCTIONED,
  WALLET_SANCTIONS_UNSET,
  type VenueConnectionRefusalCode,
} from './connection.js';

const VENUE_WALLET_CHECK_PATH = `/trpc/${PROTOCOL_VENUE_WALLET_CHECK.path}`;
const CHECK_CALLERS: readonly string[] = PROTOCOL_VENUE_WALLET_CHECK.access.callers;
const MAX_BODY_BYTES = 1_048_576;

const UUID_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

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
const UNAUTHORIZED_JSON = JSON.stringify({
  error: {
    message: 'This procedure is callable only by another INTAFACED service with valid service credentials (§2)',
    code: -32001,
    data: {
      code: 'UNAUTHORIZED',
      httpStatus: 401,
      path: PROTOCOL_VENUE_WALLET_CHECK.path,
    },
  },
});
const FORBIDDEN_JSON = JSON.stringify({
  error: {
    message: 'This service is not allowed to call this procedure',
    code: -32003,
    data: {
      code: 'FORBIDDEN',
      httpStatus: 403,
      path: PROTOCOL_VENUE_WALLET_CHECK.path,
      cause: { code: 's2s.caller_forbidden' },
    },
  },
});
const INTERNAL_ERROR_JSON = JSON.stringify({
  error: {
    message: 'Protocol request failed',
    code: -32603,
    data: {
      code: 'INTERNAL_SERVER_ERROR',
      httpStatus: 500,
      path: PROTOCOL_VENUE_WALLET_CHECK.path,
    },
  },
});

interface TrpcErrorWire {
  readonly trpcCode: 'PRECONDITION_FAILED' | 'FORBIDDEN' | 'CONFLICT' | 'BAD_REQUEST';
  readonly jsonRpcCode: number;
  readonly httpStatus: number;
}

const PRECONDITION_FAILED_WIRE: TrpcErrorWire = { trpcCode: 'PRECONDITION_FAILED', jsonRpcCode: -32012, httpStatus: 412 };
const FORBIDDEN_WIRE: TrpcErrorWire = { trpcCode: 'FORBIDDEN', jsonRpcCode: -32003, httpStatus: 403 };
const CONFLICT_WIRE: TrpcErrorWire = { trpcCode: 'CONFLICT', jsonRpcCode: -32009, httpStatus: 409 };
const BAD_REQUEST_WIRE: TrpcErrorWire = { trpcCode: 'BAD_REQUEST', jsonRpcCode: -32600, httpStatus: 400 };

const REFUSAL_WIRE: Partial<Record<VenueConnectionRefusalCode, TrpcErrorWire>> = {
  [WALLET_SESSION_UNSET]: PRECONDITION_FAILED_WIRE,
  [VENUE_CONNECTION_TTL_UNSET]: PRECONDITION_FAILED_WIRE,
  [WALLET_SANCTIONS_UNSET]: PRECONDITION_FAILED_WIRE,
  [VENUE_CONNECTION_NONE]: PRECONDITION_FAILED_WIRE,
  [VENUE_CONNECTION_EXPIRED]: PRECONDITION_FAILED_WIRE,
  [WALLET_SANCTIONED]: FORBIDDEN_WIRE,
  [WALLET_SIGNATURE_NOT_OWNER]: FORBIDDEN_WIRE,
  [VENUE_CHALLENGE_USED]: CONFLICT_WIRE,
};

export interface ProtocolHotDoorsHttpOptions {
  readonly checkVenueWallet: (input: { userId: string; address: string }) => Promise<{
    address: string;
    live: true;
    expiresAt: string | null;
  }>;
  readonly internalSecret?: string | undefined;
  readonly bodyBind?: ServiceBodyBindMode | undefined;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
}

function sendJson(res: ServerResponse, status: number, body: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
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

function parseVenueWalletCheckInput(raw: unknown): { userId: string; address: string } | null {
  if (!isRecord(raw)) return null;
  const userId = raw.userId;
  const address = raw.address;
  if (typeof userId !== 'string' || typeof address !== 'string') return null;
  if (!UUID_RE.test(userId) || !ADDRESS_RE.test(address)) return null;
  return { userId, address };
}

function venueWalletCheckBadRequestJson(rawBody: unknown): string {
  const checked = protocolVenueWalletCheckInputSchema.safeParse(rawBody);
  const message = checked.success ? 'Invalid input' : JSON.stringify(checked.error.issues, null, 2);
  return JSON.stringify({
    error: {
      message,
      code: -32600,
      data: {
        code: 'BAD_REQUEST',
        httpStatus: 400,
        path: PROTOCOL_VENUE_WALLET_CHECK.path,
      },
    },
  });
}

function authenticateCaller(req: IncomingMessage, rawBuf: Buffer, options: ProtocolHotDoorsHttpOptions): string | null {
  try {
    return verifyServiceRequest(
      { method: req.method, url: req.url, headers: req.headers, body: rawBuf },
      {
        verifier: options.s2s?.verifier,
        mode: options.s2s?.mode,
        legacySecret: options.internalSecret,
        bodyBindMode: options.bodyBind ?? 'require',
      },
    ).service;
  } catch {
    return null;
  }
}

function formatRefusal(err: VenueConnectionRefusedError): { readonly status: number; readonly body: string } {
  const wire = REFUSAL_WIRE[err.code] ?? BAD_REQUEST_WIRE;
  return {
    status: wire.httpStatus,
    body: JSON.stringify({
      error: {
        message: `${err.code}: ${err.message}`,
        code: wire.jsonRpcCode,
        data: {
          code: wire.trpcCode,
          httpStatus: wire.httpStatus,
          path: PROTOCOL_VENUE_WALLET_CHECK.path,
          cause: { code: err.code },
        },
      },
    }),
  };
}

function handleVenueWalletCheck(req: IncomingMessage, res: ServerResponse, options: ProtocolHotDoorsHttpOptions): void {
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
    const caller = authenticateCaller(req, rawBuf, options);
    if (caller === null) {
      sendJson(res, 401, UNAUTHORIZED_JSON);
      return;
    }
    if (!CHECK_CALLERS.includes(caller)) {
      sendJson(res, 403, FORBIDDEN_JSON);
      return;
    }
    const input = parseVenueWalletCheckInput(parsedJson);
    if (input === null) {
      sendJson(res, 400, venueWalletCheckBadRequestJson(parsedJson));
      return;
    }
    void Promise.resolve()
      .then(() => options.checkVenueWallet(input))
      .then((data) => sendJson(res, 200, JSON.stringify({ result: { data } })))
      .catch((err: unknown) => {
        if (err instanceof VenueConnectionRefusedError) {
          const reply = formatRefusal(err);
          sendJson(res, reply.status, reply.body);
          return;
        }
        sendJson(res, 500, INTERNAL_ERROR_JSON);
      });
  });
}

export function createProtocolHotDoorsHttpInterceptor(
  options: ProtocolHotDoorsHttpOptions,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const url = req.url;
    if (!url) return false;
    if (req.method === 'POST' && url === VENUE_WALLET_CHECK_PATH && isJsonContentType(req.headers['content-type'])) {
      handleVenueWalletCheck(req, res, options);
      return true;
    }
    return false;
  };
}
