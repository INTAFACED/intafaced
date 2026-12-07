import type { FastifyInstance } from 'fastify';
import { innerClient, type InnerClient, type InnerRefusal } from './inner.js';

/**
 * A route the redesign's front end calls, answered by our real back end in the shape of the stored answer it gets in its
 * own package: the owner decided our back end answers each of them.
 *
 * `key` is the route as `src/redesign/stored-shapes.json` names it (`GET /options/option_settings/{x}`): every `{x}` is
 * one path segment, handed to `answer` in order as `params`. The route is served at `/api/redesign` + its path, with
 * and without a trailing slash (the front end calls some with one). An answer is built only from what the owning
 * service answered through `inner`; a refusal there is answered as it came.
 */
export interface RedesignContext {
  readonly inner: InnerClient;
  readonly params: readonly string[];
  readonly query: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface RedesignAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface RedesignRoute {
  readonly key: `${'GET' | 'PATCH'} /${string}`;
  readonly answer: (ctx: RedesignContext) => Promise<RedesignAnswer>;
}

export const REDESIGN_PREFIX = '/api/redesign' as const;

/** The answer for a refused read: the owning service's own status and body. */
export const refused = (r: InnerRefusal): RedesignAnswer => ({ status: r.status, body: r.body });

/** A 200 with `body`. */
export const ok = (body: unknown): RedesignAnswer => ({ status: 200, body });

export function routeParts(key: RedesignRoute['key']): { method: 'GET' | 'PATCH'; path: string; fastifyPath: string } {
  const space = key.indexOf(' ');
  const method: 'GET' | 'PATCH' = key.startsWith('PATCH ') ? 'PATCH' : 'GET';
  const path = key.slice(space + 1);
  let n = 0;
  const fastifyPath = `${REDESIGN_PREFIX}${path.replace(/\{x\}/g, () => `:p${n++}`)}`;
  return { method, path, fastifyPath };
}

function firstValues(query: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (query === null || typeof query !== 'object') return out;
  for (const [k, v] of Object.entries(query)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === 'string') out[k] = first;
  }
  return out;
}

export function registerRedesignRoutes(app: FastifyInstance, routes: readonly RedesignRoute[]): void {
  for (const route of routes) {
    const { method, fastifyPath } = routeParts(route.key);
    const handler = async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
      const raw: unknown = req.params;
      const named = raw !== null && typeof raw === 'object' ? Object.entries(raw) : [];
      const params = named
        .filter(([k]) => /^p\d+$/.test(k))
        .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))
        .map(([, v]) => (typeof v === 'string' ? v : ''));
      const answer = await route.answer({ inner: innerClient(app, req), params, query: firstValues(req.query), body: req.body });
      reply.header('cache-control', 'no-store');
      return reply.code(answer.status).send(answer.body ?? {});
    };
    app.route({ method, url: fastifyPath, handler });
    app.route({ method, url: `${fastifyPath}/`, handler });
  }
}
