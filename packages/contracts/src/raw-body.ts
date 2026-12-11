import type { ServiceRawBody } from './service-auth.js';

/**
 * External: RAW REQUEST BYTES, RETAINED (the mechanism L2-6 was deferred for).
 *
 * The original S2S signature covered `service` and a timestamp and not the body,
 * and the reason given was accurate: "Fastify has already parsed and discarded
 * [the raw bytes] by the time the tRPC plugin builds a context." You cannot
 * digest bytes you no longer have.
 *
 * ── What was measured, not assumed
 *
 * Fastify 5.10.0, probed directly before this was written:
 *
 *   · `addContentTypeParser('application/json', { parseAs: 'buffer' }, …)`
 *     **overrides the built-in JSON parser without a prior
 *     `removeContentTypeParser`.** Worth checking, because Fastify throws
 *     `FST_ERR_CTP_ALREADY_PRESENT` for a duplicate parser in other cases and
 *     the safe-looking `remove`-then-`add` would itself throw once anything else
 *     had already replaced the parser.
 *   · `parseAs: 'buffer'` hands over the wire bytes **verbatim** — key order,
 *     runs of whitespace, and multi-byte characters all survive (a body with
 *     `café` arrived as 49 bytes for 48 characters, and re-encoded identically).
 *     This is what makes digesting sound; `JSON.stringify(req.body)` would not
 *     be, since neither key order nor whitespace is canonical.
 *   · A `; charset=utf-8` parameter on the content type still routes to the
 *     `application/json` parser, so a caller adding one does not slip past.
 *   · A bodyless request — `GET`, or `POST` with no content-type — **never
 *     invokes a content-type parser at all**, while an `onRequest` hook always
 *     runs. That asymmetry is the entire reason for the `onRequest` marker
 *     below: without it, "this request had no body" and "this service never kept
 *     the bytes" are the same observation, and they must not be.
 *
 * ── Behaviour this deliberately preserves
 *
 * Replacing the JSON parser means owning its error cases. Fastify's default
 * answers 400 with `FST_ERR_CTP_EMPTY_JSON_BODY` for an empty body and 400 with
 * `FST_ERR_CTP_INVALID_JSON_BODY` for malformed JSON, so the parser below
 * reproduces both — status **and** `code`, because a caller or a log filter may
 * be matching on either. A silent change from 400 to 500 on the money path
 * because a parser was swapped would be a poor trade for a security fix.
 *
 * The default parser is secure-json-parse with proto and constructor poisoning
 * set to `error`. A body that contains `__proto__` or `constructor.prototype`
 * throws, and Fastify catches that throw as the same invalid-JSON 400. The
 * walk below is that check: `JSON.parse` keeps those keys as own properties,
 * and handing the object to the route lets `Object.assign` and similar copies
 * pollute `Object.prototype`.
 *
 * ── Why a WeakMap and not `req.rawBody`
 *
 * The common recipe assigns the bytes onto the request object. That works, and
 * costs a global `FastifyRequest` type augmentation that leaks into every package
 * importing Fastify's types, plus a property whose name is a plain string on an
 * object a request handler can otherwise write to. Keying a module-private
 * WeakMap on the request object gives the same lifetime (entries die with the
 * request) with no ambient type change and nothing reachable from outside this
 * module.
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
