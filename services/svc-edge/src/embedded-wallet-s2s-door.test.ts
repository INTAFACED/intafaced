import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerKillSwitchGuard } from './control-plane.js';
import { KillSwitchState, resolvedPathname } from './kill-switch.js';
import { isS2sPath, resolve } from './routes.js';

vi.stubEnv('APP_ENV', 'test');

/**
 * `embeddedWallet.spend` and `embeddedWallet.outcome` are service-only and refused at the edge
 * (`404 edge.s2s_not_proxied`), never forwarded to svc-protocol — single calls, tRPC batches and encoded spellings.
 */
interface Harness {
  edge: FastifyInstance;
  protocol: FastifyInstance;
  reached: string[];
}

let harness: Harness | null = null;

afterEach(async () => {
  await harness?.edge.close();
  await harness?.protocol.close();
  harness = null;
});

async function stack(): Promise<Harness> {
  const reached: string[] = [];
  const protocol = Fastify({ logger: false, maxParamLength: 5_000 });
  protocol.all('/trpc/:path', async (req) => {
    reached.push(`/trpc/${(req.params as { path: string }).path}`);
    return { ok: true };
  });
  await protocol.ready();

  const edge = Fastify({ logger: false });
  registerKillSwitchGuard(edge, new KillSwitchState());
  edge.all('/api/*', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) return reply.code(400).send({ code: 'edge.unresolvable_path' });
    const target = resolve(pathname);
    if (!target) return reply.code(404).send({ code: 'edge.no_route' });
    if (isS2sPath(target.path)) return reply.code(404).send({ code: 'edge.s2s_not_proxied' });
    const res = await protocol.inject({ method: req.method as 'POST', url: target.path });
    return reply.code(res.statusCode).send(res.body);
  });
  await edge.ready();

  harness = { edge, protocol, reached };
  return harness;
}

const REFUSED_S2S_CALLS: ReadonlyArray<{ method: 'GET' | 'POST'; url: string }> = [
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.spend' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.outcome' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.check' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.screen' },
  { method: 'GET', url: '/api/protocol/trpc/embeddedWallet.spend' },
  { method: 'GET', url: '/api/protocol/trpc/embeddedWallet.outcome' },
  { method: 'GET', url: '/api/protocol/trpc/venueWallet.check' },
  { method: 'GET', url: '/api/protocol/trpc/venueWallet.screen' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.status,embeddedWallet.spend?batch=1' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.outcome,embeddedWallet.status?batch=1' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.status,venueWallet.check?batch=1' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.status,venueWallet.screen?batch=1' },
  { method: 'POST', url: '/api/protocol/trpc/EMBEDDEDWALLET.SPEND' },
  { method: 'POST', url: '/api/protocol/trpc/VENUEWALLET.CHECK' },
  { method: 'POST', url: '/api/protocol/trpc/VENUEWALLET.SCREEN' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.outcome/' },
];

const NON_NORMAL_CALLS: ReadonlyArray<{ method: 'GET' | 'POST'; url: string }> = [
  { method: 'POST', url: '/api/protocol/trpc/%65mbeddedWallet.spend' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet%2eoutcome' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet%2echeck' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet%2escreen' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.status;x=1,embeddedWallet.spend?batch=1' },
  { method: 'POST', url: '/api/protocol/trpc/embeddedWallet.spend;v=1' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.check;v=1' },
  { method: 'POST', url: '/api/protocol/trpc/venueWallet.screen;v=1' },
];

describe('edge refuses person calls to embeddedWallet.spend and embeddedWallet.outcome (#12384)', () => {
  it('refuses direct, batched and case-variant calls at the edge without forwarding to svc-protocol', async () => {
    const { edge, reached } = await stack();
    for (const call of REFUSED_S2S_CALLS) {
      const res = await edge.inject({ method: call.method, url: call.url });
      expect(res.statusCode, `${call.method} ${call.url} (${res.body})`).toBe(404);
      expect(res.json(), `${call.method} ${call.url}`).toMatchObject({ code: 'edge.s2s_not_proxied' });
    }
    for (const call of NON_NORMAL_CALLS) {
      const res = await edge.inject({ method: call.method, url: call.url });
      expect([400, 404], `${call.method} ${call.url} (${res.body})`).toContain(res.statusCode);
    }
    expect(reached).toEqual([]);
  });

  it('isS2sPath itself refuses encoded and semicolon-parameterized spellings as a belt', () => {
    for (const path of [
      '/trpc/embeddedWallet.spend',
      '/trpc/embeddedWallet.outcome',
      '/trpc/venueWallet.check',
      '/trpc/venueWallet.screen',
      '/trpc/%65mbeddedWallet.spend',
      '/trpc/embeddedWallet%2eoutcome',
      '/trpc/venueWallet%2echeck',
      '/trpc/venueWallet%2escreen',
      '/trpc/embeddedWallet.status;x=1,embeddedWallet.spend',
      '/trpc/embeddedWallet.spend;v=1',
      '/trpc/venueWallet.check;v=1',
      '/trpc/venueWallet.screen;v=1',
    ]) {
      expect(isS2sPath(path), path).toBe(true);
    }
    expect(isS2sPath('/trpc/embeddedWallet.status')).toBe(false);
    expect(isS2sPath('/trpc/embeddedWallet.create')).toBe(false);
    expect(isS2sPath('/trpc/venueWallet.status')).toBe(false);
    expect(isS2sPath('/trpc/venueWallet.authorize')).toBe(false);
  });

  it('still forwards person-facing embeddedWallet.status and embeddedWallet.create', async () => {
    const { edge, reached } = await stack();
    expect((await edge.inject({ method: 'GET', url: '/api/protocol/trpc/embeddedWallet.status' })).statusCode).toBe(200);
    expect((await edge.inject({ method: 'POST', url: '/api/protocol/trpc/embeddedWallet.create' })).statusCode).toBe(200);
    expect(reached).toEqual(['/trpc/embeddedWallet.status', '/trpc/embeddedWallet.create']);
  });
});
