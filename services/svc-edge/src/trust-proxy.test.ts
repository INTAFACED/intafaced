/**
 * Trusted reverse-proxy behaviour for svc-edge.
 *
 * Covers:
 *  1. Two callers behind one proxy address (vendor-shell's fixed IP) get
 *     independent rate-limit buckets, while direct untrusted peers and spoofed
 *     left-hand X-Forwarded-For headers cannot evade the throttle.
 *  2. Parsing gaps: empty/whitespace disables proxy trust everywhere; `"true"`,
 *     `"false"`, hop counts like `"1"`, and `/0` CIDRs are refused instead of
 *     throwing inside Fastify or trusting `0.0.0.1`.
 *  3. Geo-header peer trust: empty `EDGE_TRUST_PROXY` and untrusted peers under
 *     a CIDR (`EDGE_TRUST_PROXY=10.0.0.0/8`) can never claim a country via
 *     `EDGE_GEO_COUNTRY_HEADER` across `/api/*`, `/admin/*`, and matching doors.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issueAccessToken, verifyAccessToken, type TokenConfig } from '@intafaced/auth';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV } from '@intafaced/config';
import { createAdminApi } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes, registerGeoBlockGuard } from './control-plane.js';
import { GEO_BLOCK_HIT_CODE } from './geo-block.js';
import { EDGE_REGION_UNTRUSTED } from './geo-region.js';
import { registerRateLimit } from './hardening.js';
import { KillSwitchState } from './kill-switch.js';
import { httpMatchingOperator, type MatchingOperatorCall } from './matching-operator-door.js';
import { isTrustedProxyPeerFromEnv, parseEdgeTrustProxy } from './trust-proxy.js';

vi.stubEnv('APP_ENV', 'test');

const PROXY_IP = '172.30.0.10';
const EDGE_SECRET = 'edge-principal-secret-at-least-32-characters';
const tokens: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const OPERATOR = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const APPROVER = '44444444-4444-4444-8444-444444444444';

const apps: FastifyInstance[] = [];

function clearEnv(): void {
  delete process.env.EDGE_TRUST_PROXY;
  delete process.env.EDGE_GEO_COUNTRY_HEADER;
  delete process.env.DEFAULT_REGION;
  delete process.env[SANCTIONS_REGIONS_ENV];
  delete process.env[SANCTIONS_SOURCE_ENV];
}

beforeEach(() => {
  clearEnv();
});

afterEach(async () => {
  while (apps.length) await apps.pop()?.close();
  clearEnv();
  vi.unstubAllGlobals();
});

async function asOperator(scopes: string[] = ['admin:read', 'admin:write']): Promise<string> {
  const { token } = await issueAccessToken({ userId: OPERATOR, sessionId: SESSION, scopes, tier: 'institutional', mfa: true }, tokens);
  return `Bearer ${token}`;
}

async function throttledEdge(rawTrustProxy: string | undefined, max = 3): Promise<FastifyInstance> {
  const trustProxy = parseEdgeTrustProxy(rawTrustProxy);
  const app = Fastify({
    logger: false,
    ...(trustProxy.enabled ? { trustProxy: trustProxy.fastifyTrustProxy } : {}),
  });
  await registerRateLimit(app, { enabled: true, max, windowMs: 60_000, trustProxy: trustProxy.enabled });
  app.get('/api/ping', async (req) => ({ ok: true, ip: req.ip }));
  await app.ready();
  apps.push(app);
  return app;
}

describe('parseEdgeTrustProxy & peer matching', () => {
  it('treats unset, empty, and whitespace as disabled', () => {
    for (const raw of [undefined, '', '   ']) {
      const parsed = parseEdgeTrustProxy(raw);
      expect(parsed.enabled).toBe(false);
      expect(parsed.fastifyTrustProxy).toBe(false);
      expect(parsed.isTrustedPeer('127.0.0.1')).toBe(false);
      expect(isTrustedProxyPeerFromEnv(raw, '127.0.0.1')).toBe(false);
    }
  });

  it('rejects booleans, hop counts, /0 wildcards, trailing commas and invalid entries', () => {
    for (const bad of ['true', 'false', '1', '0', '2', 'loopback', '0.0.0.0/0', '::/0', '10.0.0.0/33', '172.30.0.10,', 'bad']) {
      expect(() => parseEdgeTrustProxy(bad), bad).toThrow(/EDGE_TRUST_PROXY/);
      expect(isTrustedProxyPeerFromEnv(bad, '127.0.0.1'), bad).toBe(false);
      expect(isTrustedProxyPeerFromEnv(bad, '0.0.0.1'), bad).toBe(false);
    }
  });

  it('matches exact IPs, CIDRs, and IPv4-mapped IPv6 peers and rejects everything else', () => {
    const policy = parseEdgeTrustProxy('172.30.0.10, 10.0.0.0/8, ::1, fd00::/8');
    expect(policy.enabled).toBe(true);
    for (const allowed of ['172.30.0.10', '::ffff:172.30.0.10', '10.1.2.3', '::ffff:10.255.0.1', '::1', 'fd12::1']) {
      expect(policy.isTrustedPeer(allowed), allowed).toBe(true);
    }
    for (const denied of ['172.30.0.11', '192.168.1.50', '127.0.0.1', '11.0.0.1', 'fe80::1', '', undefined, null]) {
      expect(policy.isTrustedPeer(denied), String(denied)).toBe(false);
    }
  });
});

describe('rate limit behind one proxy address', () => {
  it('limits only the abusive caller when two callers arrive through the trusted proxy address', async () => {
    const app = await throttledEdge(PROXY_IP, 3);
    const attackerStatuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/ping',
        remoteAddress: PROXY_IP,
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      attackerStatuses.push(res.statusCode);
    }
    expect(attackerStatuses).toEqual([200, 200, 200, 429]);

    const otherCustomer = await app.inject({
      method: 'GET',
      url: '/api/ping',
      remoteAddress: PROXY_IP,
      headers: { 'x-forwarded-for': '203.0.113.20' },
    });
    expect(otherCustomer.statusCode).toBe(200);
    expect(otherCustomer.json()).toEqual({ ok: true, ip: '203.0.113.20' });

    // IPv4-mapped IPv6 socket peer matches the same configured IPv4 proxy address.
    const mappedCustomer = await app.inject({
      method: 'GET',
      url: '/api/ping',
      remoteAddress: `::ffff:${PROXY_IP}`,
      headers: { 'x-forwarded-for': '203.0.113.21' },
    });
    expect(mappedCustomer.statusCode).toBe(200);
    expect(mappedCustomer.json()).toEqual({ ok: true, ip: '203.0.113.21' });
  });

  it('collapses both callers into one bucket when EDGE_TRUST_PROXY is unset (regression proof)', async () => {
    const app = await throttledEdge(undefined, 3);
    for (let i = 0; i < 3; i += 1) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/ping',
        remoteAddress: PROXY_IP,
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(res.statusCode).toBe(200);
    }
    const otherCustomer = await app.inject({
      method: 'GET',
      url: '/api/ping',
      remoteAddress: PROXY_IP,
      headers: { 'x-forwarded-for': '203.0.113.20' },
    });
    expect(otherCustomer.statusCode).toBe(429);
  });

  it('prevents an untrusted direct peer or a spoofed left-hand X-Forwarded-For from escaping its bucket', async () => {
    const app = await throttledEdge(PROXY_IP, 3);
    const directStatuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/ping',
        remoteAddress: '198.51.100.7',
        headers: { 'x-forwarded-for': `198.51.100.${100 + i}` },
      });
      directStatuses.push(res.statusCode);
    }
    expect(directStatuses).toEqual([200, 200, 200, 429]);

    const spoofedStatuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/ping',
        remoteAddress: PROXY_IP,
        headers: { 'x-forwarded-for': `198.51.100.${200 + i}, 203.0.113.30` },
      });
      spoofedStatuses.push(res.statusCode);
    }
    expect(spoofedStatuses).toEqual([200, 200, 200, 429]);
  });
});

describe('geo-header peer trust across /api, /admin, and matching doors', () => {
  async function buildDoorApp(matching?: MatchingOperatorCall) {
    const app = Fastify({ logger: false });
    registerGeoBlockGuard(app);
    const admin = createAdminApi(new KillSwitchState(), {
      tokens,
      ledger: null,
      approvals: stubApprovalConsumer(APPROVER),
    });
    registerAdminRoutes(app, admin, matching ?? null);
    app.get('/api/trade/health', async () => ({ ok: true }));
    await app.ready();
    apps.push(app);
    return app;
  }

  it('empty EDGE_TRUST_PROXY does not trust EDGE_GEO_COUNTRY_HEADER on any door', async () => {
    process.env[SANCTIONS_REGIONS_ENV] = 'AA:test-fixture-not-a-real-list';
    process.env.EDGE_TRUST_PROXY = '';
    process.env.EDGE_GEO_COUNTRY_HEADER = 'cf-ipcountry';
    const seenRegions: (string | undefined)[] = [];
    const matching: MatchingOperatorCall = async (_path, _method, _principal, _body, region) => {
      seenRegions.push(region);
      return { status: 200, body: { venueHalted: false, restingOrders: 0, markets: [] } };
    };
    const app = await buildDoorApp(matching);

    const api = await app.inject({
      method: 'GET',
      url: '/api/trade/health',
      remoteAddress: '10.1.2.3',
      headers: { 'cf-ipcountry': 'DE' },
    });
    expect(api.statusCode).toBe(403);
    expect(api.json()).toMatchObject({ code: EDGE_REGION_UNTRUSTED });

    const auth = await asOperator();
    const status = await app.inject({
      method: 'GET',
      url: '/admin/status',
      remoteAddress: '10.1.2.3',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json().region).toMatchObject({ code: 'XX', regionResolved: false, source: 'header_ignored_no_trust' });

    const geoProbe = await app.inject({
      method: 'GET',
      url: '/admin/compliance/geo-block',
      remoteAddress: '10.1.2.3',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });
    expect(geoProbe.statusCode).toBe(200);
    expect(geoProbe.json().regionResolved).toBe(false);

    const inFlight = await app.inject({
      method: 'GET',
      url: '/admin/matching/in-flight',
      remoteAddress: '10.1.2.3',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });
    expect(inFlight.statusCode).toBe(200);
    expect(seenRegions).toEqual(['XX']);

    // httpMatchingOperator fallback (no request headers) also stays XX with empty EDGE_TRUST_PROXY.
    let sentRegion: unknown;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sentRegion = (init.headers as Record<string, unknown>)['x-intafaced-region'];
      return new Response(JSON.stringify({ venueHalted: false }), { status: 200 });
    });
    const { token } = await issueAccessToken(
      { userId: OPERATOR, sessionId: SESSION, scopes: ['admin:read'], tier: 'institutional', mfa: false },
      tokens,
    );
    const principal = await verifyAccessToken(token, tokens);
    const call = httpMatchingOperator('http://matching.test', 1000, EDGE_SECRET);
    await call('/operator/in-flight', 'GET', principal);
    expect(sentRegion).toBe('XX');
  });

  it('with EDGE_TRUST_PROXY=10.0.0.0/8, an untrusted peer cannot claim a country while a trusted peer can', async () => {
    process.env[SANCTIONS_REGIONS_ENV] = 'AA:test-fixture-not-a-real-list';
    process.env.EDGE_TRUST_PROXY = '10.0.0.0/8';
    process.env.EDGE_GEO_COUNTRY_HEADER = 'cf-ipcountry';
    const seenRegions: (string | undefined)[] = [];
    const matching: MatchingOperatorCall = async (_path, _method, _principal, _body, region) => {
      seenRegions.push(region);
      return { status: 200, body: { venueHalted: false, restingOrders: 0, markets: [] } };
    };
    const app = await buildDoorApp(matching);

    // Untrusted peer attempting to claim DE is refused.
    const untrustedApi = await app.inject({
      method: 'GET',
      url: '/api/trade/health',
      remoteAddress: '192.168.1.50',
      headers: { 'cf-ipcountry': 'DE' },
    });
    expect(untrustedApi.statusCode).toBe(403);
    expect(untrustedApi.json()).toMatchObject({ code: EDGE_REGION_UNTRUSTED });

    const auth = await asOperator();
    const untrustedStatus = await app.inject({
      method: 'GET',
      url: '/admin/status',
      remoteAddress: '192.168.1.50',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });
    expect(untrustedStatus.json().region).toMatchObject({
      code: 'XX',
      regionResolved: false,
      source: 'header_ignored_no_trust',
    });

    await app.inject({
      method: 'GET',
      url: '/admin/matching/in-flight',
      remoteAddress: '192.168.1.50',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });

    // Trusted peer in 10.0.0.0/8 (plain IPv4 and IPv4-mapped IPv6) resolves the header.
    const trustedClear = await app.inject({
      method: 'GET',
      url: '/api/trade/health',
      remoteAddress: '10.1.2.3',
      headers: { 'cf-ipcountry': 'DE' },
    });
    expect(trustedClear.statusCode).toBe(200);

    const trustedMappedBlocked = await app.inject({
      method: 'GET',
      url: '/api/trade/health',
      remoteAddress: '::ffff:10.1.2.3',
      headers: { 'cf-ipcountry': 'AA' },
    });
    expect(trustedMappedBlocked.statusCode).toBe(403);
    expect(trustedMappedBlocked.json()).toMatchObject({ code: GEO_BLOCK_HIT_CODE });

    await app.inject({
      method: 'GET',
      url: '/admin/matching/in-flight',
      remoteAddress: '10.1.2.3',
      headers: { authorization: auth, 'cf-ipcountry': 'DE' },
    });
    expect(seenRegions).toEqual(['XX', 'DE']);
  });
});
