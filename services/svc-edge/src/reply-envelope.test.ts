import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerCors, type OriginAllowlist } from './cors.js';
import { quotaRefuseBody, scopeRefuseBody } from './gateway-plane.js';
import { registerRateLimit } from './hardening.js';
import { markProxied, registerReplyEnvelope, REQUEST_ID_OPTIONS } from './reply-envelope.js';

/**
 * RC-developer-03 and DV-errors-01, against Fastify's own pipeline: every reply carries the request id and the
 * two server times; every `/api/*` error body carries the same request id; an edge refusal also carries a docs
 * link and an `edge.` code; a service's error body is otherwise left exactly as the service sent it.
 */

const APP = 'https://app.example.com';
const allowlist: OriginAllowlist = { origins: [APP], configured: true, source: 'configured', summary: 'test' };

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

/** The edge's hooks in `index.ts` order, with stand-in routes for an edge refusal and a proxied answer. */
async function edge(options: { clock?: () => number; bodyLimit?: number; rateMax?: number; log?: (line: string) => void } = {}) {
  const logger = options.log ? { level: 'warn', stream: { write: options.log } } : false;
  const app = Fastify({ logger, bodyLimit: options.bodyLimit ?? 1024, ...REQUEST_ID_OPTIONS });
  apps.push(app);
  registerReplyEnvelope(app, options.clock);
  registerCors(app, allowlist);
  await registerRateLimit(app, { enabled: options.rateMax !== undefined, max: options.rateMax ?? 1, windowMs: 60_000, trustProxy: false });
  await app.register(async (api) => {
    api.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    api.get('/api/edge-refusal', async (_req, reply) => reply.code(503).send({ error: 'Switched off', code: 'edge.module_killed' }));
    // An uncatalogued code whose `error` is the dotted key itself, as `userCopy` renders it.
    api.get('/api/uncatalogued', async (_req, reply) => reply.code(503).send({ error: 'edge.module_killed', code: 'edge.module_killed' }));
    // Codes the edge sends on purpose that are not `edge.*`: never renamed.
    api.get('/api/frozen', async (_req, reply) => reply.code(403).send({ error: 'x', code: 'account_frozen' }));
    api.get('/api/csrf', async (_req, reply) => reply.code(403).send({ error: 'x', code: 'auth.csrf_origin_required' }));
    // Thrown errors: Fastify's error handler serialises them with `statusCode` in the body.
    api.get('/api/throws-url', async () => {
      throw Object.assign(new Error('Invalid URL: http://internal-host:4001/secret'), { code: 'ERR_INVALID_URL' });
    });
    api.get('/api/throws-token', async () => {
      throw Object.assign(new Error('jwt signature mismatch for kid k-17'), { code: 'token.invalid', statusCode: 401 });
    });
    api.get('/api/throws-edge', async () => {
      throw Object.assign(new Error('Too many requests. Wait a moment.'), { code: 'edge.rate_limited', statusCode: 429 });
    });
    api.get('/api/v1/orders-scope', async (_req, reply) => reply.code(403).send(scopeRefuseBody('trade', 'trade:write')));
    api.get('/api/pay/scope', async (_req, reply) => reply.code(403).send(scopeRefuseBody('pay', 'pay:write')));
    api.get('/api/quota', async (_req, reply) => reply.code(429).send(quotaRefuseBody(3)));
    api.post('/api/echo', async () => ({ ok: true }));
    api.get('/api/service/:status', async (req, reply) => {
      const { status } = req.params as { status: string };
      const { body, type } = req.query as { body: string; type?: string };
      markProxied(req);
      return reply
        .code(Number(status))
        .header('content-type', type ?? 'application/json')
        .send(body);
    });
  });
  app.get('/admin/refusal', async (_req, reply) => reply.code(403).send({ error: 'no', code: 'edge.admin_denied' }));
  app.get('/health', async () => ({ ok: true }));
  return app;
}

describe('an edge refusal under /api/*: one shape', () => {
  it('the trade-door scope refusal keeps its CCXT class, scope code and permission-table link (J-developer-03 #7)', async () => {
    const app = await edge();
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders-scope' });
    const body = res.json();
    expect(res.statusCode).toBe(403);
    expect(JSON.stringify(body)).toMatch(/scope/);
    expect(body).toMatchObject({
      code: 'PermissionDenied',
      intafacedCode: 'scope.denied',
      docs: '/developers/permissions',
      requestId: res.headers['x-request-id'],
    });
  });
});
