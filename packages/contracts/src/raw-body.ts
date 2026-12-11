import type { ServiceRawBody } from './service-auth.js';

/**
 * External: Fastify's `parseAs: 'buffer'` content-type parser hands over the wire bytes verbatim, and a bodyless request
 * never invokes a content-type parser while an `onRequest` hook always runs.
 */

const RETAINED = new WeakMap<object, Buffer>();
const RETENTION_ACTIVE = new WeakSet<object>();

const EMPTY = Buffer.alloc(0);

const DEFAULT_CONTENT_TYPES = ['application/json'] as const;

type ParserDone = (err: Error | null, body?: unknown) => void;
type HookDone = (err?: Error) => void;

export interface RawBodyHost {
  addContentTypeParser(
    contentType: string,
    options: { parseAs: 'buffer' },
    handler: (req: object, body: Buffer, done: ParserDone) => void,
  ): unknown;
  addHook(name: 'onRequest', hook: (req: object, reply: unknown, done: HookDone) => void): unknown;
}

function httpError(message: string, code: string): Error {
  return Object.assign(new Error(message), { statusCode: 400, code });
}

const PROTO_KEY = '__proto__';

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function assertNoPrototypePoison(value: unknown): void {
  if (value === null || typeof value !== 'object') return;

  const next: object[] = [value];
  while (next.length > 0) {
    const node = next.pop();
    if (node === undefined) continue;

    if (hasOwn(node, PROTO_KEY)) {
      throw new SyntaxError('Object contains forbidden prototype property');
    }

    const ctor = hasOwn(node, 'constructor') ? (node as { constructor?: unknown }).constructor : undefined;
    if (ctor !== null && typeof ctor === 'object' && hasOwn(ctor, 'prototype')) {
      throw new SyntaxError('Object contains forbidden prototype property');
    }

    for (const key in node) {
      const child = (node as Record<string, unknown>)[key];
      if (child !== null && typeof child === 'object') next.push(child);
    }
  }
}

export function retainRawBody(app: RawBodyHost, contentTypes: readonly string[] = DEFAULT_CONTENT_TYPES): void {
  app.addHook('onRequest', (req, _reply, done) => {
    RETENTION_ACTIVE.add(req);
    done();
  });

  for (const contentType of contentTypes) {
    app.addContentTypeParser(contentType, { parseAs: 'buffer' }, (req, body, done) => {
      RETAINED.set(req, body);

      if (body.length === 0) {
        done(httpError(`Body cannot be empty when content-type is set to '${contentType}'`, 'FST_ERR_CTP_EMPTY_JSON_BODY'));
        return;
      }

      try {
        const parsed: unknown = JSON.parse(body.toString('utf8'));
        assertNoPrototypePoison(parsed);
        done(null, parsed);
      } catch {
        done(httpError(`Body is not valid JSON but content-type is set to '${contentType}'`, 'FST_ERR_CTP_INVALID_JSON_BODY'));
      }
    });
  }
}

function announcesBody(req: object): boolean {
  const headers = (req as { headers?: Record<string, string | string[] | undefined> }).headers;
  if (headers === undefined || headers === null) return true;
  if (headers['transfer-encoding'] !== undefined) return true;
  const raw = headers['content-length'];
  if (raw === undefined) return false;
  const length = Array.isArray(raw) ? raw.join(',') : raw;
  return !/^\s*0+\s*$/.test(length);
}

export function rawBodyOf(req: object): ServiceRawBody {
  const bytes = RETAINED.get(req);
  if (bytes !== undefined) return { retained: true, bytes };
  if (RETENTION_ACTIVE.has(req)) return announcesBody(req) ? { retained: false, unread: true } : { retained: true, bytes: EMPTY };
  return { retained: false };
}

export function inboundRawBodyOf(req: object & { body?: unknown }): ServiceRawBody {
  if (typeof req.body === 'string') return { retained: true, bytes: Buffer.from(req.body, 'utf8') };
  if (Buffer.isBuffer(req.body)) return { retained: true, bytes: req.body };
  return rawBodyOf(req);
}
