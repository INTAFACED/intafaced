import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AUTH_ERRORS_PATH } from '@intafaced/contracts/auth-errors';
import { refusalCopy } from './user-copy.js';
import { API_VERSION_REPLY_HEADERS } from './api-version.js';

export const REQUEST_ID_HEADER = 'x-request-id' as const;
const SERVER_RECEIVED_HEADER = 'x-server-received' as const;
const SERVER_SENT_HEADER = 'x-server-sent' as const;

export const EXPOSED_RESPONSE_HEADERS = [
  REQUEST_ID_HEADER,
  SERVER_RECEIVED_HEADER,
  SERVER_SENT_HEADER,
  ...API_VERSION_REPLY_HEADERS,
] as const;

const ERRORS_DOCS = '/developers/errors' as const;
export const AUTH_ERRORS_DOCS = AUTH_ERRORS_PATH;

export const REQUEST_ID_OPTIONS = {
  genReqId: (): string => randomUUID(),
  requestIdHeader: false,
} as const;

const AUTH_CODE = /^(edge\.api_key_|edge\.authority_|account_frozen$)/;

const FRAMEWORK_CODES: Readonly<Record<string, string>> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'edge.body_too_large',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'edge.unsupported_media_type',
};

const LINKABLE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;

export function docsFor(code: string | undefined): string {
  if (!code || !LINKABLE.test(code)) return ERRORS_DOCS;
  return `${AUTH_CODE.test(code) ? AUTH_ERRORS_DOCS : ERRORS_DOCS}#${code}`;
}

function plainObject(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function nestedDocs(body: Record<string, unknown>): string | undefined {
  const error = body.error;
  if (!error || typeof error !== 'object') return undefined;
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return undefined;
  const docs = (data as { docs?: unknown }).docs;
  return typeof docs === 'string' ? docs : undefined;
}

const CODE_LIKE = /^[A-Za-z_]+(\.[A-Za-z0-9_]+)+$/;

function sentence(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !CODE_LIKE.test(value);
}

export interface RenamedError {
  readonly code: string | undefined;
  readonly message: string | undefined;
}

export function completeEdgeErrorBody(
  text: string,
  input: { requestId: string; status: number; onRenamed?: (original: RenamedError) => void },
): string {
  const body = plainObject(text);
  if (!body) return text;
  const rawCode = typeof body.code === 'string' ? body.code : undefined;
  const thrown = typeof body.statusCode === 'number';
  let code = rawCode;
  let renamed = false;
  if (thrown && !rawCode?.startsWith('edge.')) {
    code =
      (rawCode !== undefined ? FRAMEWORK_CODES[rawCode] : undefined) ??
      (input.status >= 500 ? 'edge.internal_error' : 'edge.request_invalid');
    renamed = true;
  } else if (rawCode === undefined && (body.error === undefined || typeof body.error === 'string')) {
    code = input.status >= 500 ? 'edge.internal_error' : 'edge.request_invalid';
  }
  const out: Record<string, unknown> = { ...body };
  if (thrown) delete out.statusCode;
  if (code !== undefined) out.code = code;
  if (renamed) {
    input.onRenamed?.({ code: rawCode, message: typeof body.message === 'string' ? body.message : undefined });
    out.message = refusalCopy(code, input.status);
    out.error = out.message;
  } else if (!sentence(out.message)) {
    out.message = sentence(body.error) ? body.error : refusalCopy(code, input.status);
  }
  if (typeof out.docs !== 'string') out.docs = nestedDocs(body) ?? docsFor(code);
  out.requestId = input.requestId;
  return JSON.stringify(out);
}

export function stampProxiedErrorBody(text: string, requestId: string): string {
  const body = plainObject(text);
  if (!body || Object.hasOwn(body, 'requestId')) return text;
  const end = text.lastIndexOf('}');
  if (end < 0) return text;
  const field = `"requestId":${JSON.stringify(requestId)}`;
  const separator = Object.keys(body).length === 0 ? '' : ',';
  return `${text.slice(0, end)}${separator}${field}${text.slice(end)}`;
}

const PROXIED = Symbol('edge.proxied');
const RECEIVED = Symbol('edge.received');

type Marked = FastifyRequest & { [PROXIED]?: true; [RECEIVED]?: number };

export function markProxied(req: FastifyRequest): void {
  (req as Marked)[PROXIED] = true;
}

function isApiPath(url: string): boolean {
  const pathname = url.split('?')[0] ?? url;
  return pathname === '/api' || pathname.startsWith('/api/');
}

function isJson(contentType: unknown): boolean {
  const value = Array.isArray(contentType) ? contentType[0] : contentType;
  return typeof value === 'string' && /^application\/json\b/i.test(value);
}

export function registerReplyEnvelope(app: FastifyInstance, clock: () => number = Date.now): void {
  app.addHook('onRequest', async (req) => {
    (req as Marked)[RECEIVED] = clock();
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const marked = req as Marked;
    const received = marked[RECEIVED] ?? clock();
    const requestId = String(req.id);
    reply.header(REQUEST_ID_HEADER, requestId);
    reply.header(SERVER_RECEIVED_HEADER, String(received));

    let out = payload;
    if (reply.statusCode >= 400 && typeof payload === 'string' && isApiPath(req.url) && isJson(reply.getHeader('content-type'))) {
      out = marked[PROXIED]
        ? stampProxiedErrorBody(payload, requestId)
        : completeEdgeErrorBody(payload, {
            requestId,
            status: reply.statusCode,
            onRenamed: (original) => req.log.warn({ original, status: reply.statusCode }, 'edge: thrown error renamed for the client'),
          });
    }
    reply.header(SERVER_SENT_HEADER, String(Math.max(clock(), received)));
    return out;
  });
}
