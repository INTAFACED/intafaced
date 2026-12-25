import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { replyErrorCode, ERROR_CODE_BODY_MAX } from './key-call-log.js';

const ACCOUNT_CALL_MSG = 'edge.account_call';
const VENUE_REFUSAL_TEXT_MAX = 300;
const VENUE_PATH = /^\/api\/v1\/venue(\/|$)/;
const ACCOUNT_CALL_DEDUPE_MAX_ENTRIES = 4_096;

export interface AccountCallLogOptions {
  readonly dedupeGetMs?: number;
  readonly clock?: () => number;
}

interface AccountCallLine {
  readonly accountId: string;
  readonly viaKey: boolean;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly code: string | null;
  readonly refusal?: string;
}

const MessageBody = z.object({ message: z.string() });

function payloadText(payload: unknown): string | null {
  if (typeof payload === 'string') return payload;
  if (Buffer.isBuffer(payload)) return payload.toString('utf8');
  return null;
}

function venueRefusalText(path: string, status: number, payload: unknown): string | null {
  if (status < 400 || !VENUE_PATH.test(path)) return null;
  const text = payloadText(payload);
  if (text === null || text.length > ERROR_CODE_BODY_MAX) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = MessageBody.safeParse(body);
  if (!parsed.success) return null;
  const words = parsed.data.message.replace(/\s+/g, ' ').trim();
  return words === '' ? null : words.slice(0, VENUE_REFUSAL_TEXT_MAX);
}

function accountCallLine(input: {
  readonly principal: { readonly userId?: string | null; readonly kid?: string | null } | null | undefined;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly payload: unknown;
}): AccountCallLine | null {
  const accountId = input.principal?.userId;
  if (!accountId) return null;
  const path = (input.url.split('?')[0] || '/').slice(0, 512);
  const refusal = venueRefusalText(path, input.status, input.payload);
  return {
    accountId: accountId.slice(0, 64),
    viaKey: Boolean(input.principal?.kid),
    method: input.method.toUpperCase().slice(0, 16),
    path,
    status: input.status,
    code: replyErrorCode(input.status, input.payload),
    ...(refusal === null ? {} : { refusal }),
  };
}

type Caller = { readonly userId?: string | null; readonly kid?: string | null };
const callerOf = new WeakMap<FastifyRequest, Caller>();

export function rememberCaller(req: FastifyRequest, principal: Caller | null | undefined): void {
  if (principal) callerOf.set(req, principal);
}

function shouldSkipDuplicateGet(
  seen: Map<string, number>,
  line: AccountCallLine,
  opts: { readonly dedupeGetMs: number; readonly now: number },
): boolean {
  if (opts.dedupeGetMs <= 0 || line.method !== 'GET' || line.status >= 400) return false;
  const key = `${line.accountId}|${line.viaKey ? '1' : '0'}|${line.path}|${line.status}`;
  const prev = seen.get(key);
  if (prev !== undefined && opts.now - prev < opts.dedupeGetMs) return true;
  seen.delete(key);
  seen.set(key, opts.now);
  if (seen.size > ACCOUNT_CALL_DEDUPE_MAX_ENTRIES) {
    for (const [entryKey, seenAt] of seen) {
      if (opts.now - seenAt >= opts.dedupeGetMs) seen.delete(entryKey);
    }
    while (seen.size > ACCOUNT_CALL_DEDUPE_MAX_ENTRIES) {
      const oldest = seen.keys().next().value;
      if (oldest === undefined) break;
      seen.delete(oldest);
    }
  }
  return false;
}

export function registerAccountCallLog(app: FastifyInstance, options: AccountCallLogOptions = {}): void {
  const dedupeGetMs = options.dedupeGetMs ?? 0;
  const clock = options.clock ?? Date.now;
  const seenGets = new Map<string, number>();
  app.addHook('onSend', async (req, reply, payload) => {
    const line = accountCallLine({ principal: callerOf.get(req), method: req.method, url: req.url, status: reply.statusCode, payload });
    if (line && !shouldSkipDuplicateGet(seenGets, line, { dedupeGetMs, now: clock() })) {
      req.log.info(line, ACCOUNT_CALL_MSG);
    }
    return payload;
  });
}
