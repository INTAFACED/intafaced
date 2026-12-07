import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { z } from 'zod';
import { registerRedesignRoutes, REDESIGN_PREFIX, type RedesignRoute } from './route.js';
import { storedShapeMismatches, type StoredShape } from './stored-shape.js';

/**
 * Test support for the redesign routes: a Fastify app with the routes mounted as the edge mounts them, and the owning
 * services' doors (`/api/...`) answered by `upstream`, keyed by pathname (`/api/identity/trpc/preferences.get`,
 * `/api/v1/venue/markets`). A tRPC answer is wrapped in its envelope by `trpc()`. Every read a route makes goes through
 * `app.inject`, as in the edge.
 */
export type Upstream = Record<
  string,
  (req: { query: Record<string, string>; body: unknown; method: string }) => { status: number; body: unknown }
>;

export const trpc = (data: unknown) => () => ({ status: 200, body: { result: { data } } });
export const rest = (body: unknown) => () => ({ status: 200, body });
export const refuse = (status: number, body: unknown) => () => ({ status, body });

const storedShape = z.object({ status: z.number(), body: z.string(), fields: z.record(z.string(), z.string()).nullable() });
const readJson = (name: string): unknown => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));

export const STORED: Readonly<Record<string, StoredShape>> = z.record(z.string(), storedShape).parse(readJson('./stored-shapes.json'));

export async function redesignApp(routes: readonly RedesignRoute[], upstream: Upstream): Promise<FastifyInstance & { asked: string[] }> {
  const base: FastifyInstance = Fastify();
  const app = Object.assign(base, { asked: new Array<string>() });
  registerRedesignRoutes(app, routes);
  app.all('/api/*', async (req, reply) => {
    const url = new URL(req.url, 'http://edge');
    if (url.pathname.startsWith(REDESIGN_PREFIX)) return reply.code(404).send({ code: 'edge.no_route' });
    app.asked.push(`${req.method} ${url.pathname}`);
    const handler = upstream[url.pathname];
    if (!handler) return reply.code(404).send({ code: 'edge.no_route' });
    const query = Object.fromEntries(url.searchParams);
    const res = handler({ query, body: req.body, method: req.method });
    return reply.code(res.status).send(res.body);
  });
  await app.ready();
  return app;
}

export const NO_COUNTERPART: Readonly<Record<string, Readonly<Record<string, string>>>> = z
  .record(z.string(), z.record(z.string(), z.string()))
  .parse(readJson('./no-counterpart.json'));

const answerBody = z.record(z.string(), z.unknown());

/** Calls the route at its served path and checks the answer against its stored shape. Returns the body. */
export async function expectStoredShape(
  app: FastifyInstance,
  key: string,
  call: string | { readonly url: string; readonly method?: 'GET' | 'PATCH'; readonly payload?: Record<string, unknown> },
): Promise<Record<string, unknown>> {
  const shape = STORED[key];
  if (!shape) throw new Error(`${key} is not in stored-shapes.json`);
  const { url, method = 'GET', payload } = typeof call === 'string' ? { url: call } : call;
  const res = await app.inject({
    method,
    url: `${REDESIGN_PREFIX}${url}`,
    headers: { authorization: 'Bearer TEST' },
    ...(payload === undefined ? {} : { payload }),
  });
  const parsed: unknown = res.body ? JSON.parse(res.body) : {};
  expect(
    storedShapeMismatches(shape, { status: res.statusCode, body: parsed }, NO_COUNTERPART[key]),
    `${key}: ${res.body.slice(0, 400)}`,
  ).toEqual([]);
  return answerBody.parse(parsed);
}
