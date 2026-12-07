import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { ProcedureRecord, TrpcTransport } from '@intafaced/contracts/procedure';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';

/**
 * How a redesign route reads our real back end: as the caller, through this edge's own door.
 *
 * Each read is a second request into this same edge (`app.inject`), carrying the caller's own headers and socket address,
 * so it passes every guard the caller's direct call would (bearer, kill switch, region, network, rate limit, the proxy's
 * signed principal) and reaches the owning service exactly as the app's call does. The edge holds no state and no second
 * copy of any service's rules: a route only reshapes what the owning service answered.
 */

type TrpcRecord = ProcedureRecord & TrpcTransport;

/** A read the owning service refused or answered in a shape we could not verify: the route answers it as it came. */
export interface InnerRefusal {
  readonly ok: false;
  readonly status: number;
  readonly body: unknown;
}

export type InnerResult<T> = { readonly ok: true; readonly data: T } | InnerRefusal;

export interface InnerClient {
  /** One tRPC call by its record (`packages/contracts`), as the app's `api.call` sends it. */
  call<R extends TrpcRecord>(record: R, input: z.input<R['input']>): Promise<InnerResult<z.output<R['output']>>>;
  /** One read of the public REST door (`/api/v1<path>`), as the app's `api.rest` sends it, parsed by `schema`. */
  rest<S extends z.ZodType>(path: `/${string}`, schema: S, query?: Readonly<Record<string, string>>): Promise<InnerResult<z.output<S>>>;
}

/** Headers that describe the outer request's own body or connection, never forwarded onto a read with a different one. */
const NOT_FORWARDED = new Set(['content-length', 'content-type', 'transfer-encoding', 'connection', 'accept-encoding', 'expect']);

export function forwardedHeaders(req: FastifyRequest): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || NOT_FORWARDED.has(name)) continue;
    out[name] = value;
  }
  return out;
}

/** The answer we could not verify: a 502 naming the read, never a guessed body. */
export const UNVERIFIED_READ = 'edge.redesign_unverified_read' as const;

function parseBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}

export function innerClient(app: FastifyInstance, req: FastifyRequest): InnerClient {
  const headers = forwardedHeaders(req);
  const remoteAddress = req.socket.remoteAddress ?? '127.0.0.1';

  async function send(method: 'GET' | 'POST', url: string, body?: string): Promise<{ status: number; body: unknown }> {
    const res = await app.inject({
      method,
      url,
      remoteAddress,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: body }),
    });
    return { status: res.statusCode, body: parseBody(res.body) };
  }

  const unverified = (what: string): InnerRefusal => ({
    ok: false,
    status: 502,
    body: { code: UNVERIFIED_READ, error: `The answer from ${what} was not the shape it publishes, so nothing is shown from it.` },
  });

  return {
    async call(record, input) {
      if (!record.module) throw new Error(`${record.name} names no module the edge routes`);
      const request = trpcRecordRequest(record, `/api/${record.module}`, input);
      const res = await send(request.method, request.url, request.body);
      if (res.status < 200 || res.status >= 300) return { ok: false, status: res.status, body: res.body };
      const data = trpcRecordReply(record, res.body);
      return data === null ? unverified(record.name) : { ok: true, data };
    },
    async rest(path, schema, query) {
      const search = new URLSearchParams(query ?? {});
      const res = await send('GET', `/api/v1${path}${search.size ? `?${search}` : ''}`);
      if (res.status < 200 || res.status >= 300) return { ok: false, status: res.status, body: res.body };
      const parsed = schema.safeParse(res.body);
      return parsed.success ? { ok: true, data: parsed.data } : unverified(`/api/v1${path}`);
    },
  };
}
