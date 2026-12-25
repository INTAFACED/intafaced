import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isRecord } from '@intafaced/contracts/guards';
import { z } from 'zod';
import { replyErrorCode, ERROR_CODE_BODY_MAX } from './key-call-log.js';

const ACCOUNT_CALL_MSG = 'edge.account_call';
const VENUE_REFUSAL_TEXT_MAX = 300;
const VENUE_PATH = /^\/api\/v1\/venue(\/|$)/;
const TRPC_BATCH_PATH = /^(\/api\/[a-z0-9-]+\/trpc\/)([^/?]+)$/;
const TRPC_BATCH_BODY_MAX = 512 * 1024;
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

function batchItemStatus(item: Record<string, unknown>, fallbackStatus: number): number {
  const err = isRecord(item.error) ? item.error : undefined;
  const data = isRecord(err?.data) ? err.data : undefined;
  const httpStatus = data?.httpStatus;
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus <= 599) return httpStatus;
  return fallbackStatus >= 400 && fallbackStatus <= 599 ? fallbackStatus : 500;
}

function batchedTrpcLines(input: {
  readonly accountId: string;
  readonly viaKey: boolean;
  readonly method: string;
  readonly rawPath: string;
  readonly status: number;
  readonly payload: unknown;
}): AccountCallLine[] | null {
  const match = TRPC_BATCH_PATH.exec(input.rawPath);
  if (!match) return null;
  const [, prefix, tail] = match;
  if (!prefix || !tail || !tail.includes(',')) return null;
  let decodedTail = tail;
  try {
    decodedTail = decodeURIComponent(tail);
  } catch {
    return null;
  }
  const procs = decodedTail.split(',').filter((p) => p.length > 0);
  if (procs.length <= 1) return null;
  const text = payloadText(input.payload);
  if (text === null || text.length > TRPC_BATCH_BODY_MAX) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(body) || body.length !== procs.length) return null;
  const lines: AccountCallLine[] = [];
  for (let i = 0; i < procs.length; i += 1) {
    const item = body[i];
    const path = `${prefix}${procs[i]}`.slice(0, 512);
    if (isRecord(item) && 'error' in item) {
      const status = batchItemStatus(item, input.status);
      lines.push({
        accountId: input.accountId,
        viaKey: input.viaKey,
        method: input.method,
        path,
        status,
        code: replyErrorCode(status, JSON.stringify(item)),
      });
    } else {
      lines.push({
        accountId: input.accountId,
        viaKey: input.viaKey,
        method: input.method,
        path,
        status: 200,
        code: null,
      });
    }
  }
  return lines;
}

function accountCallLines(input: {
  readonly principal: { readonly userId?: string | null; readonly kid?: string | null } | null | undefined;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly payload: unknown;
}): AccountCallLine[] {
  const accountId = input.principal?.userId;
  if (!accountId) return [];
  const rawPath = input.url.split('?')[0] || '/';
  const shortAccount = accountId.slice(0, 64);
  const viaKey = Boolean(input.principal?.kid);
  const method = input.method.toUpperCase().slice(0, 16);
  const unpacked = batchedTrpcLines({
    accountId: shortAccount,
    viaKey,
    method,
    rawPath,
    status: input.status,
    payload: input.payload,
  });
  if (unpacked !== null) return unpacked;
  const path = rawPath.slice(0, 512);
  const refusal = venueRefusalText(path, input.status, input.payload);
  return [
    {
      accountId: shortAccount,
      viaKey,
      method,
      path,
      status: input.status,
      code: replyErrorCode(input.status, input.payload),
      ...(refusal === null ? {} : { refusal }),
    },
  ];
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
    const lines = accountCallLines({
      principal: callerOf.get(req),
      method: req.method,
      url: req.url,
      status: reply.statusCode,
      payload,
    });
    const now = clock();
    for (const line of lines) {
      if (!shouldSkipDuplicateGet(seenGets, line, { dedupeGetMs, now })) {
        req.log.info(line, ACCOUNT_CALL_MSG);
      }
    }
    return payload;
  });
}
