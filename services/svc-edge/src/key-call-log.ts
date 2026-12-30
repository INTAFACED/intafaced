import { createHash } from 'node:crypto';
import { loggedPath } from './request-logging.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { API_CALL_ERROR_CODE, type ApiKeyCallRecordInput } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_RECORD_CALL } from '@intafaced/contracts/identity-developer-keys-procedures';
import { trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';
import { looksLikeApiKey } from './principal-exchange.js';
import { normalizeIp } from './request-client-ip.js';

const KEY_CALL_REPORT_TIMEOUT_MS = 1_000;
export const MAX_IN_FLIGHT_KEY_CALL_REPORTS = 64;

export function presentedKeyHash(authorization: string | string[] | undefined): string | null {
  const raw = Array.isArray(authorization) ? authorization[0] : authorization;
  const match = raw ? /^Bearer\s+(.+)$/i.exec(raw.trim()) : null;
  const token = match?.[1];
  if (!token || !looksLikeApiKey(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}

export const ERROR_CODE_BODY_MAX = 64 * 1024;

const JsonObject = z.record(z.string(), z.unknown());

function objectAt(value: unknown): Record<string, unknown> | undefined {
  const parsed = JsonObject.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function codeAt(value: unknown): string | null {
  return typeof value === 'string' && API_CALL_ERROR_CODE.test(value) ? value : null;
}

function dottedAt(value: unknown): string | null {
  const code = codeAt(value);
  return code !== null && code.includes('.') ? code : null;
}

export function replyErrorCode(status: number, payload: unknown): string | null {
  if (status < 400) return null;
  const text = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) ? payload.toString('utf8') : null;
  if (text === null || text.length > ERROR_CODE_BODY_MAX) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const record = objectAt(body);
  if (record === undefined) return null;
  const error = objectAt(record.error);
  const data = objectAt(error?.data);
  return (
    dottedAt(record.code) ??
    codeAt(record.intafacedCode) ??
    codeAt(record.code) ??
    codeAt(objectAt(data?.cause)?.code) ??
    codeAt(data?.intafacedCode) ??
    codeAt(data?.appCode) ??
    codeAt(error?.code) ??
    codeAt(data?.code)
  );
}

export function keyCallReport(input: {
  readonly keyHash: string;
  readonly requestId: string;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly errorCode?: string | null;
  readonly clientIp: string | null;
  readonly at: Date;
}): ApiKeyCallRecordInput {
  return {
    keyHash: input.keyHash,
    requestId: input.requestId.slice(0, 128),
    method: input.method.toUpperCase().slice(0, 16),
    path: (loggedPath(input.url).split('?')[0] || '/').slice(0, 512),
    status: input.status,
    errorCode: input.errorCode ?? null,
    clientIp: input.clientIp ? input.clientIp.slice(0, 64) : null,
    at: input.at.toISOString(),
  };
}

export async function reportKeyCall(options: {
  readonly identityUrl: string;
  readonly identityOwnershipSecret: string;
  readonly s2s?: EdgeS2s | undefined;
  readonly fetch?: typeof globalThis.fetch;
  readonly report: ApiKeyCallRecordInput;
}): Promise<boolean> {
  try {
    const sent = trpcRecordRequest(IDENTITY_DEVELOPER_KEYS_RECORD_CALL, options.identityUrl.replace(/\/+$/, ''), options.report);
    const target = sent.url;
    const body = sent.body ?? '';
    const response = await (options.fetch ?? globalThis.fetch)(target, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        ...identityCallHeaders(options.identityOwnershipSecret, options.s2s, {
          method: 'POST',
          target,
          body,
          contentType: 'application/json',
        }),
      },
      signal: AbortSignal.timeout(KEY_CALL_REPORT_TIMEOUT_MS),
    });
    await response.arrayBuffer().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

export interface KeyCallLogOptions {
  readonly identityUrl: string;
  readonly identityOwnershipSecret: string | undefined;
  readonly s2s?: EdgeS2s | undefined;
  readonly maxInFlight?: number;
  readonly reportCall?: typeof reportKeyCall;
  readonly now?: () => Date;
}

export function registerKeyCallLog(app: FastifyInstance, options: KeyCallLogOptions): void {
  const identityOwnershipSecret = options.identityOwnershipSecret;
  if (!identityOwnershipSecret) return;
  const maxInFlight = options.maxInFlight ?? MAX_IN_FLIGHT_KEY_CALL_REPORTS;
  const sendReport = options.reportCall ?? reportKeyCall;
  const now = options.now ?? (() => new Date());
  const inFlight = new Set<Promise<void>>();

  app.addHook('onSend', async (req, reply, payload) => {
    const keyHash = presentedKeyHash(req.headers.authorization);
    if (!keyHash) return payload;

    const report = keyCallReport({
      keyHash,
      requestId: String(req.id),
      method: req.method,
      url: req.url,
      status: reply.statusCode,
      errorCode: replyErrorCode(reply.statusCode, payload),
      clientIp: normalizeIp(req.ip),
      at: now(),
    });

    if (inFlight.size >= maxInFlight) {
      req.log.warn({ path: report.path, inFlight: inFlight.size, maxInFlight }, 'edge: key call report dropped');
      return payload;
    }

    const log = req.log;
    const track = (async () => {
      try {
        const recorded = await sendReport({
          identityUrl: options.identityUrl,
          identityOwnershipSecret,
          s2s: options.s2s,
          report,
        });
        if (!recorded) log.warn({ path: report.path }, 'edge: key call not recorded');
      } catch {
        log.warn({ path: report.path }, 'edge: key call not recorded');
      }
    })();
    const done: Promise<void> = track.finally(() => {
      inFlight.delete(done);
    });
    inFlight.add(done);

    return payload;
  });

  app.addHook('onClose', async () => {
    while (inFlight.size > 0) {
      await Promise.allSettled(inFlight);
    }
  });
}
