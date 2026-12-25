import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { EDGE_PRINCIPAL_REFUSE_CODE, EdgePostureError } from '@intafaced/config';
import {
  createEdgeContext,
  EdgeTrustError,
  encodePrincipal,
  signPrincipalHeader,
  verifyForwardedPrincipal,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  generateEdgePrincipalKeyPair,
  signPrincipalHeaderEd25519,
  type EdgeRequest,
} from './edge.js';
import { retainRawBody, type RawBodyHost } from './raw-body.js';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from './service-auth.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a'.repeat(32);
const OTHER_SECRET = 'b'.repeat(32);

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: '11111111-1111-4111-8111-111111111111',
    userId: '11111111-1111-4111-8111-111111111111',
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function forward(p: Principal, secret = SECRET, region = 'XX'): { raw: string; sig: string } {
  const raw = encodePrincipal(p);
  return { raw, sig: signPrincipalHeader(raw, secret, region) };
}

describe('edge principal — forgery', () => {
  it('refuses a self-escalated principal replayed under a captured signature', () => {
    const honest = principal({ scopes: ['trade:read'], mfa: false });
    const { sig } = forward(honest);

    const escalated = encodePrincipal(principal({ scopes: ['admin:treasury', 'trade:withdraw'], mfa: true, tier: 'institutional' }));

    const { principal: got, rejected } = verifyForwardedPrincipal(escalated, sig, SECRET);

    expect(got).toBeNull();
    expect(rejected).toBe('bad-signature');
  });
});

describe('edge principal — expiry', () => {
  it('refuses a signed but expired principal', () => {
    const p = principal({ expiresAt: new Date(TEST_NOW_MS - 1) });
    const { raw, sig } = forward(p);

    expect(verifyForwardedPrincipal(raw, sig, SECRET)).toEqual({ principal: null, rejected: 'expired' });
  });
});

describe('createEdgeContext', () => {
  it('refuses to build without a secret, at boot rather than per request', () => {
    expect(() => createEdgeContext({ secret: '', serviceName: 'svc-test' })).toThrow(EdgeTrustError);
    expect(() => createEdgeContext({ secret: 'short', serviceName: 'svc-test' })).toThrow(/at least 32/);
  });

  it('refuses a present internal secret shorter than 32 characters and does not mount, including svc-ledger', () => {
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'short' })).toThrow(EdgeTrustError);
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'short' })).toThrow(/svc-ledger/);
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'c'.repeat(31) })).toThrow(/at least 32/);
  });

  it('L2-4: rejects when region header does not match the signed region', () => {
    const ctx = createEdgeContext({ secret: SECRET, serviceName: 'svc-test' });
    const { raw, sig } = forward(principal(), SECRET, 'GB');

    const built = ctx({
      headers: { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': 'US' },
      id: 'req-2',
    });

    expect(built.principal).toBeNull();
  });
});

const S2S_BODY = JSON.stringify({ amount: '10.000000000000000001' });

function retainedEdgeRequest(headers: Record<string, string | string[] | undefined>, body: string): EdgeRequest {
  const parsers: RawBodyHost['addContentTypeParser'] extends (
    contentType: string,
    options: { parseAs: 'buffer' },
    handler: infer H,
  ) => unknown
    ? H[]
    : never = [];
  const hooks: RawBodyHost['addHook'] extends (name: 'onRequest', hook: infer H) => unknown ? H[] : never = [];
  const host: RawBodyHost = {
    addContentTypeParser(_contentType, _options, handler) {
      parsers.push(handler);
      return undefined;
    },
    addHook(_name, h) {
      hooks.push(h);
      return undefined;
    },
  };
  retainRawBody(host);
  const req: EdgeRequest = { headers };
  for (const onRequest of hooks) onRequest(req, {}, () => undefined);
  for (const parse of parsers) parse(req, Buffer.from(body, 'utf8'), () => undefined);
  return req;
}

describe('createEdgeContext — S2S body bind (tRPC HMAC)', () => {
  it('refuses a valid v2 signature replayed over a mutated tRPC body when bytes were retained', () => {
    const headers = serviceAuthHeadersForBody('svc-trade', OTHER_SECRET, S2S_BODY);
    const tampered = S2S_BODY.replace('10.000000000000000001', '99999.000000000000000001');
    expect(tampered).not.toBe(S2S_BODY);

    for (const bodyBindMode of ['accept-both', 'require'] as const) {
      const ctx = createEdgeContext({
        secret: SECRET,
        serviceName: 'svc-test',
        internalSecret: OTHER_SECRET,
        bodyBindMode,
      });
      expect(ctx(retainedEdgeRequest(headers, tampered)).service).toBeNull();
    }
  });

  it('defaults to require: a legacy v1 caller (unbound signature) is refused', () => {
    const headers = serviceAuthHeaders('svc-trade', OTHER_SECRET);
    const ctx = createEdgeContext({ secret: SECRET, serviceName: 'svc-test', internalSecret: OTHER_SECRET });

    expect(ctx({ headers }).service).toBeNull();
  });

  describe('tRPC adapter request (marker set, body as the wire string)', () => {
    function adapterRequest(headers: Record<string, string>, body: string | undefined): EdgeRequest {
      const hooks: Array<(req: object, reply: unknown, done: () => void) => void> = [];
      retainRawBody({
        addContentTypeParser: () => undefined,
        addHook: (_name, hook) => {
          hooks.push(hook);
          return undefined;
        },
      });
      const req: EdgeRequest = {
        headers: { ...headers, ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) },
        ...(body === undefined ? {} : { body }),
      };
      for (const hook of hooks) hook(req, {}, () => undefined);
      return req;
    }
    const ctx = () => createEdgeContext({ secret: SECRET, serviceName: 'svc-test', internalSecret: OTHER_SECRET });

    it('refuses an EMPTY-body signature replayed against an attacker body', () => {
      const headers = serviceAuthHeadersForBody('svc-edge', OTHER_SECRET, '');
      expect(ctx()(adapterRequest(headers, S2S_BODY)).service).toBeNull();
    });
  });
});

describe('edge principal — only svc-edge can sign (Ed25519)', () => {
  const edge = generateEdgePrincipalKeyPair();
  const LIMITS = { maxLifetimeSeconds: 120, clockSkewSeconds: 10 };
  const TRUST = { publicKey: edge.publicKey, limits: LIMITS };
  const founder = principal({ scopes: ['admin:write', 'admin:treasury', 'trade:write'], tier: 'institutional', mfa: true });
  const signed = (p: Principal = principal(), now = new Date(TEST_NOW_MS), region = 'DE') => {
    const raw = encodeForwardedPrincipal(p, LIMITS.maxLifetimeSeconds, now);
    return { raw, sig: signPrincipalHeaderEd25519(raw, edge.privateKey, region) };
  };

  it('a different key pair (any non-edge service) cannot sign for the edge', () => {
    const rogue = generateEdgePrincipalKeyPair();
    const raw = encodeForwardedPrincipal(founder, LIMITS.maxLifetimeSeconds);
    const sig = signPrincipalHeaderEd25519(raw, rogue.privateKey, 'DE');
    expect(verifyForwardedPrincipal(raw, sig, TRUST, new Date(TEST_NOW_MS), 'DE').rejected).toBe('bad-signature');
  });

  it('binds the region: a different region header refuses', () => {
    const { raw, sig } = signed(principal(), new Date(TEST_NOW_MS), 'DE');
    expect(verifyForwardedPrincipal(raw, sig, TRUST, new Date(TEST_NOW_MS), 'US').rejected).toBe('bad-signature');
  });

  it('is short-lived: expiry is clamped to the maximum, and a longer one is refused even when validly signed', () => {
    const now = new Date(TEST_NOW_MS);
    const long = principal({ expiresAt: new Date(now.getTime() + 15 * 60_000) });
    const clamped = JSON.parse(encodeForwardedPrincipal(long, LIMITS.maxLifetimeSeconds, now)) as { expiresAt: string; iat: number };
    expect(Date.parse(clamped.expiresAt) - clamped.iat * 1000).toBeLessThanOrEqual(LIMITS.maxLifetimeSeconds * 1000);
    const raw = encodePrincipal(long);
    const stretched = JSON.stringify({ ...(JSON.parse(raw) as object), iat: Math.floor(now.getTime() / 1000) });
    const sig = signPrincipalHeaderEd25519(stretched, edge.privateKey, 'DE');
    expect(verifyForwardedPrincipal(stretched, sig, TRUST, now, 'DE').principal).toBeNull();
  });

  it('refuses a signed principal with no iat, and one issued in the future', () => {
    const raw = encodePrincipal(principal());
    const noIat = signPrincipalHeaderEd25519(raw, edge.privateKey, 'DE');
    expect(verifyForwardedPrincipal(raw, noIat, TRUST, new Date(TEST_NOW_MS), 'DE').rejected).toBe('malformed');
    const future = encodeForwardedPrincipal(principal(), LIMITS.maxLifetimeSeconds, new Date(TEST_NOW_MS + 120_000));
    const sig = signPrincipalHeaderEd25519(future, edge.privateKey, 'DE');
    expect(verifyForwardedPrincipal(future, sig, TRUST, new Date(TEST_NOW_MS), 'DE').rejected).toBe('malformed');
  });

  // Catches: a receiver with the edge public key still accepting a forged shared-secret principal with no issue time; both forms are strings, no type tells them apart
  it('refuses a bare-hex HMAC principal with no iat in production posture even when secret is passed alongside the public key', () => {
    const forged = forward(founder, SECRET, 'DE');
    expect(JSON.parse(forged.raw)).not.toHaveProperty('iat');
    const modern = signed(principal({ scopes: ['trade:read'] }));

    const strictCtx = createEdgeContext({
      secret: SECRET,
      edgePublicKey: edge.publicKey,
      principalLimits: LIMITS,
      allowLegacyHmac: false,
      serviceName: 'svc-test',
    });
    expect(
      strictCtx({ headers: { [EDGE_PRINCIPAL_HEADER]: forged.raw, [EDGE_SIGNATURE_HEADER]: forged.sig, 'x-intafaced-region': 'DE' } })
        .principal,
    ).toBeNull();
    expect(
      strictCtx({ headers: { [EDGE_PRINCIPAL_HEADER]: modern.raw, [EDGE_SIGNATURE_HEADER]: modern.sig, 'x-intafaced-region': 'DE' } })
        .principal?.scopes,
    ).toEqual(['trade:read']);

    const prevAppEnv = process.env.APP_ENV;
    for (const appEnv of ['prod', 'staging']) {
      process.env.APP_ENV = appEnv;
      try {
        const prodCtx = createEdgeContext({
          secret: SECRET,
          edgePublicKey: edge.publicKey,
          principalLimits: LIMITS,
          serviceName: 'svc-test',
        });
        expect(
          prodCtx({ headers: { [EDGE_PRINCIPAL_HEADER]: forged.raw, [EDGE_SIGNATURE_HEADER]: forged.sig, 'x-intafaced-region': 'DE' } })
            .principal,
        ).toBeNull();
        expect(
          prodCtx({ headers: { [EDGE_PRINCIPAL_HEADER]: modern.raw, [EDGE_SIGNATURE_HEADER]: modern.sig, 'x-intafaced-region': 'DE' } })
            .principal?.scopes,
        ).toEqual(['trade:read']);
      } finally {
        if (prevAppEnv === undefined) delete process.env.APP_ENV;
        else process.env.APP_ENV = prevAppEnv;
      }
    }
  });

  // Catches: a prod or staging receiver mounting /trpc on the shared-secret user signature alone; the refusal reads the environment at boot
  it('refuses to boot a prod or staging receiver that would verify with the shared secret alone', () => {
    const prevAppEnv = process.env.APP_ENV;
    try {
      for (const appEnv of ['prod', 'staging']) {
        process.env.APP_ENV = appEnv;
        expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-test' })).toThrow(EdgePostureError);
        expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-test' })).toThrow(EDGE_PRINCIPAL_REFUSE_CODE);
        expect(() => createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-test' })).not.toThrow();
      }
      process.env.APP_ENV = 'test';
      expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-test' })).not.toThrow();
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
    }
  });

  it('the asymmetric form refuses (fails closed) when lifetime and skew are not supplied or are invalid', () => {
    const { raw, sig } = signed();
    const bad = [
      undefined,
      {},
      { maxLifetimeSeconds: 60 },
      { clockSkewSeconds: 5 },
      { maxLifetimeSeconds: 0, clockSkewSeconds: 5 },
      { maxLifetimeSeconds: 60, clockSkewSeconds: -1 },
      { maxLifetimeSeconds: 60.5, clockSkewSeconds: 5 },
      { maxLifetimeSeconds: Number.NaN, clockSkewSeconds: 5 },
    ];
    for (const limits of bad) {
      const trust = { publicKey: edge.publicKey, limits } as never;
      expect(verifyForwardedPrincipal(raw, sig, trust, new Date(TEST_NOW_MS), 'DE')).toEqual({ principal: null, rejected: 'unconfigured' });
    }
  });

  it('reuses per-request principal verification across multiple createEdgeContext callers without serving expired or tampered headers', () => {
    const first = createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-trade-guard' });
    const second = createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-trade-route' });
    const { raw, sig } = signed(principal({ scopes: ['trade:read'] }), new Date(TEST_NOW_MS), 'DE');
    const headers: Record<string, string> = {
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: sig,
      'x-intafaced-region': 'DE',
    };
    const ctx1 = first({ headers });
    ctx1.principal!.scopes.push('admin:treasury');
    const ctx2 = second({ headers });
    expect(ctx2.principal?.scopes).toEqual(['trade:read']);

    // Mutating the signature on the same headers object must invalidate the cache hit
    headers[EDGE_SIGNATURE_HEADER] = 'ed25519:' + 'A'.repeat(86);
    expect(second({ headers }).principal).toBeNull();

    // A signature that proved right for one set of words proves nothing about others, on any request
    const other = signed(principal({ userId: '99999999-9999-4999-8999-999999999999' }), new Date(TEST_NOW_MS), 'DE');
    expect(second({ headers: { ...headers, [EDGE_SIGNATURE_HEADER]: sig, [EDGE_PRINCIPAL_HEADER]: other.raw } }).principal).toBeNull();
    expect(second({ headers: { ...headers, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': 'FR' } }).principal).toBeNull();
    const stranger = createEdgeContext({
      edgePublicKey: generateEdgePrincipalKeyPair().publicKey,
      principalLimits: LIMITS,
      serviceName: 'svc-other',
    });
    expect(stranger({ headers: { ...headers, [EDGE_SIGNATURE_HEADER]: sig } }).principal).toBeNull();

    // Advancing clock past expiry must refuse even on cached headers
    headers[EDGE_SIGNATURE_HEADER] = sig;
    expect(second({ headers }).principal?.userId).toBe(principal().userId);
    vi.setSystemTime(TEST_NOW_MS + 120_000);
    expect(second({ headers }).principal).toBeNull();
  });

  it('keeps up to 4,096 verified signatures in true LRU order so active users stay hot while preserving expiry and tamper checks', () => {
    const ctx = createEdgeContext({
      secret: SECRET,
      edgePublicKey: edge.publicKey,
      principalLimits: LIMITS,
      allowLegacyHmac: true,
      serviceName: 'svc-trade',
    });
    const hotUser = '11111111-1111-4111-8111-000000000001';
    const coldUser = '11111111-1111-4111-8111-000000000002';
    const hot = signed(principal({ sub: hotUser, userId: hotUser }), new Date(TEST_NOW_MS), 'DE');
    const cold = signed(principal({ sub: coldUser, userId: coldUser }), new Date(TEST_NOW_MS), 'DE');
    const makeHeaders = (raw: string, sig: string, region: string): Record<string, string> => ({
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: sig,
      'x-intafaced-region': region,
    });

    expect(ctx({ headers: makeHeaders(hot.raw, hot.sig, 'DE') }).principal?.userId).toBe(hotUser);
    expect(ctx({ headers: makeHeaders(cold.raw, cold.sig, 'DE') }).principal?.userId).toBe(coldUser);

    // Fill the remaining 4,094 slots so total cached signatures = 4,096 (hot is oldest, cold is second oldest).
    for (let i = 0; i < 4_094; i++) {
      const filler = forward(principal({ sid: `22222222-2222-4222-8222-${String(i).padStart(12, '0')}` }), SECRET, 'XX');
      expect(ctx({ headers: makeHeaders(filler.raw, filler.sig, 'XX') }).principal).not.toBeNull();
    }

    const parseSpy = vi.spyOn(JSON, 'parse');
    try {
      // Touching `hot` with a fresh headers object must hit the 4,096-entry signature cache (0 JSON.parse) and refresh its LRU recency.
      expect(ctx({ headers: makeHeaders(hot.raw, hot.sig, 'DE') }).principal?.userId).toBe(hotUser);
      expect(parseSpy).toHaveBeenCalledTimes(0);

      // Inserting a 4,097th signature must evict `cold` (now LRU), NOT `hot`.
      const overflow = forward(principal({ sid: '22222222-2222-4222-8222-999999999999' }), SECRET, 'XX');
      expect(ctx({ headers: makeHeaders(overflow.raw, overflow.sig, 'XX') }).principal).not.toBeNull();

      parseSpy.mockClear();
      expect(ctx({ headers: makeHeaders(hot.raw, hot.sig, 'DE') }).principal?.userId).toBe(hotUser);
      expect(parseSpy).toHaveBeenCalledTimes(0);

      // `cold` was evicted, so re-verifying it parses and verifies again.
      expect(ctx({ headers: makeHeaders(cold.raw, cold.sig, 'DE') }).principal?.userId).toBe(coldUser);
      expect(parseSpy).toHaveBeenCalledTimes(1);

      // Security validations still hold on LRU-hot entries: wrong region, tampered body, and expiry all refuse.
      expect(ctx({ headers: makeHeaders(hot.raw, hot.sig, 'US') }).principal).toBeNull();
      expect(ctx({ headers: makeHeaders(cold.raw, hot.sig, 'DE') }).principal).toBeNull();
      vi.setSystemTime(TEST_NOW_MS + 120_000);
      expect(ctx({ headers: makeHeaders(hot.raw, hot.sig, 'DE') }).principal).toBeNull();
    } finally {
      parseSpy.mockRestore();
    }
  });
});
