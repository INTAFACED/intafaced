import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import {
  createEdgeContext,
  encodePrincipal,
  signPrincipalHeader,
  verifyForwardedPrincipal,
  EdgeTrustError,
  EDGE_PRINCIPAL_HEADER,
  EDGE_PRINCIPAL_LIMITS_INVALID,
  EDGE_PRINCIPAL_LIMITS_REQUIRED,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  forwardedPrincipalHeaders,
  generateEdgePrincipalKeyPair,
  signPrincipalHeaderEd25519,
  type EdgeRequest,
} from './edge.js';
import { retainRawBody } from './raw-body.js';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from './service-auth.js';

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
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function forward(p: Principal, secret = SECRET, region = 'XX'): { raw: string; sig: string } {
  const raw = encodePrincipal(p);
  return { raw, sig: signPrincipalHeader(raw, secret, region) };
}




describe('edge principal — pay step-up claim', () => {
  it('forwards stp through encode, sign, and verifyForwardedPrincipal', () => {
    const p = principal({ stp: ['pay:refund'], scopes: ['pay:refund', 'identity:read'], mfa: true });
    const raw = encodePrincipal(p);
    const sig = signPrincipalHeader(raw, SECRET);
    const { principal: got, rejected } = verifyForwardedPrincipal(raw, sig, SECRET);

    expect(rejected).toBeNull();
    expect(got?.stp).toEqual(['pay:refund']);
  });
});



describe('createEdgeContext', () => {

  it('refuses a present internal secret shorter than 32 characters and does not mount, including svc-ledger', () => {
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'short' })).toThrow(EdgeTrustError);
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'short' })).toThrow(/svc-ledger/);
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-ledger', internalSecret: 'c'.repeat(31) })).toThrow(/at least 32/);
  });







});

const S2S_BODY = JSON.stringify({ amount: '10.000000000000000001' });


describe('createEdgeContext — S2S body bind (tRPC HMAC)', () => {


  it('defaults to require: v2 without retained bytes is refused (body-unavailable)', () => {
    const headers = serviceAuthHeadersForBody('svc-trade', OTHER_SECRET, S2S_BODY);
    const ctx = createEdgeContext({ secret: SECRET, serviceName: 'svc-test', internalSecret: OTHER_SECRET });

    expect(ctx({ headers }).service).toBeNull();
  });

  it('accept-both stays reachable as an explicit downgrade and still admits unretained v2', () => {
    const headers = serviceAuthHeadersForBody('svc-trade', OTHER_SECRET, S2S_BODY);
    const ctx = createEdgeContext({
      secret: SECRET,
      serviceName: 'svc-test',
      internalSecret: OTHER_SECRET,
      bodyBindMode: 'accept-both',
    });

    expect(ctx({ headers }).service).toBe('svc-trade');
  });


  it('defaults to require: a legacy v1 caller (unbound signature) is refused', () => {
    const headers = serviceAuthHeaders('svc-trade', OTHER_SECRET);
    const ctx = createEdgeContext({ secret: SECRET, serviceName: 'svc-test', internalSecret: OTHER_SECRET });

    expect(ctx({ headers }).service).toBeNull();
  });

  it('accept-both still admits a legacy v1 caller when explicitly chosen', () => {
    const headers = serviceAuthHeaders('svc-trade', OTHER_SECRET);
    const ctx = createEdgeContext({
      secret: SECRET,
      serviceName: 'svc-test',
      internalSecret: OTHER_SECRET,
      bodyBindMode: 'accept-both',
    });

    expect(ctx({ headers }).service).toBe('svc-trade');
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

    it('accepts an honest v2 call signed over the exact wire text', () => {
      const headers = serviceAuthHeadersForBody('svc-trade', OTHER_SECRET, S2S_BODY);
      expect(ctx()(adapterRequest(headers, S2S_BODY)).service).toBe('svc-trade');
    });

    it('refuses an EMPTY-body signature replayed against an attacker body', () => {
      const headers = serviceAuthHeadersForBody('svc-edge', OTHER_SECRET, '');
      expect(ctx()(adapterRequest(headers, S2S_BODY)).service).toBeNull();
    });

    it('refuses a body altered after signing', () => {
      const headers = serviceAuthHeadersForBody('svc-trade', OTHER_SECRET, S2S_BODY);
      const altered = S2S_BODY.replace('10.', '99.');
      expect(ctx()(adapterRequest(headers, altered)).service).toBeNull();
    });

    it('refuses a marked request that announced a body nobody kept, in both modes', () => {
      const headers = serviceAuthHeadersForBody('svc-edge', OTHER_SECRET, '');
      for (const bodyBindMode of ['accept-both', 'require'] as const) {
        const edge = createEdgeContext({ secret: SECRET, serviceName: 'svc-test', internalSecret: OTHER_SECRET, bodyBindMode });
        const req = adapterRequest(headers, undefined);
        req.headers['content-length'] = '40';
        expect(edge(req).service).toBeNull();
      }
    });

    it('still accepts an honest bodyless call signed over the empty body', () => {
      const headers = serviceAuthHeadersForBody('svc-edge', OTHER_SECRET, '');
      expect(ctx()(adapterRequest(headers, undefined)).service).toBe('svc-edge');
    });
  });
});

describe('edge principal — only svc-edge can sign (Ed25519)', () => {
  const edge = generateEdgePrincipalKeyPair();
  const LIMITS = { maxLifetimeSeconds: 120, clockSkewSeconds: 10 };
  const TRUST = { publicKey: edge.publicKey, limits: LIMITS };
  const founder = principal({ scopes: ['admin:write', 'admin:treasury', 'trade:write'], tier: 'institutional', mfa: true });
  const signed = (p: Principal = principal(), now = new Date(), region = 'DE') => {
    const raw = encodeForwardedPrincipal(p, LIMITS.maxLifetimeSeconds, now);
    return { raw, sig: signPrincipalHeaderEd25519(raw, edge.privateKey, region) };
  };

  it('publishes the public key as raw 32 bytes, base64url', () => {
    expect(Buffer.from(edge.publicKey, 'base64url')).toHaveLength(32);
  });

  it('a verify-only service accepts what the edge signed, and the claims survive', () => {
    const { raw, sig } = signed(principal({ scopes: ['trade:read'], tier: 'full' }));
    const got = verifyForwardedPrincipal(raw, sig, TRUST, new Date(), 'DE');
    expect(got.rejected).toBeNull();
    expect(got.principal?.scopes).toEqual(['trade:read']);
    expect(got.principal?.tier).toBe('full');
  });


  it('the legacy shared-secret form still verifies for any holder of the secret until services migrate', () => {
    const forged = forward(founder, SECRET, 'DE');
    expect(verifyForwardedPrincipal(forged.raw, forged.sig, SECRET, new Date(), 'DE').principal?.scopes).toContain('admin:treasury');
  });

  it('a public-key-only verifier refuses a principal minted with the old shared secret', () => {
    const forged = forward(founder, SECRET, 'DE');
    const got = verifyForwardedPrincipal(forged.raw, forged.sig, TRUST, new Date(), 'DE');
    expect(got).toEqual({ principal: null, rejected: 'bad-signature' });
  });

  it('a different key pair (any non-edge service) cannot sign for the edge', () => {
    const rogue = generateEdgePrincipalKeyPair();
    const raw = encodeForwardedPrincipal(founder, LIMITS.maxLifetimeSeconds);
    const sig = signPrincipalHeaderEd25519(raw, rogue.privateKey, 'DE');
    expect(verifyForwardedPrincipal(raw, sig, TRUST, new Date(), 'DE').rejected).toBe('bad-signature');
  });

  it('scopes cannot be widened in transit: any change to the header bytes breaks the signature', () => {
    const { raw, sig } = signed(principal({ scopes: ['trade:read'] }));
    const widened = JSON.stringify({ ...(JSON.parse(raw) as object), scopes: ['trade:read', 'admin:treasury'] });
    expect(verifyForwardedPrincipal(widened, sig, TRUST, new Date(), 'DE').rejected).toBe('bad-signature');
  });

  it('binds the region: a different region header refuses', () => {
    const { raw, sig } = signed(principal(), new Date(), 'DE');
    expect(verifyForwardedPrincipal(raw, sig, TRUST, new Date(), 'US').rejected).toBe('bad-signature');
  });

  it('is short-lived: expiry is clamped to the maximum, and a longer one is refused even when validly signed', () => {
    const now = new Date();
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
    expect(verifyForwardedPrincipal(raw, noIat, TRUST, new Date(), 'DE').rejected).toBe('malformed');
    const future = encodeForwardedPrincipal(principal(), LIMITS.maxLifetimeSeconds, new Date(Date.now() + 120_000));
    const sig = signPrincipalHeaderEd25519(future, edge.privateKey, 'DE');
    expect(verifyForwardedPrincipal(future, sig, TRUST, new Date(), 'DE').rejected).toBe('malformed');
  });

  it('refuses an Ed25519 signature when the verifier has no public key', () => {
    const { raw, sig } = signed();
    expect(verifyForwardedPrincipal(raw, sig, SECRET, new Date(), 'DE').rejected).toBe('bad-signature');
  });

  it('createEdgeContext boots with only the public key, and hands back the exact edge bytes to forward', () => {
    const ctx = createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-test' });
    const { raw, sig } = signed(principal({ scopes: ['trade:read'] }));
    const out = ctx({ headers: { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': 'DE' } });
    expect(out.principal?.scopes).toEqual(['trade:read']);
    expect(forwardedPrincipalHeaders(out)).toEqual({
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: sig,
      'x-intafaced-region': 'DE',
    });
  });

  it('createEdgeContext with only the public key treats a shared-secret principal as anonymous and forwards nothing', () => {
    const ctx = createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-test' });
    const forged = forward(founder, SECRET, 'DE');
    const out = ctx({ headers: { [EDGE_PRINCIPAL_HEADER]: forged.raw, [EDGE_SIGNATURE_HEADER]: forged.sig, 'x-intafaced-region': 'DE' } });
    expect(out.principal).toBeNull();
    expect(forwardedPrincipalHeaders(out)).toEqual({});
  });

  it('createEdgeContext refuses to boot with neither a public key nor a secret, or with a malformed key', () => {
    expect(() => createEdgeContext({ serviceName: 'svc-test' })).toThrow(EdgeTrustError);
    expect(() => createEdgeContext({ edgePublicKey: 'not-a-key', principalLimits: LIMITS, serviceName: 'svc-test' })).toThrow(
      EdgeTrustError,
    );
    expect(() =>
      createEdgeContext({ edgePublicKey: Buffer.alloc(31).toString('base64url'), principalLimits: LIMITS, serviceName: 'svc-test' }),
    ).toThrow(EdgeTrustError);
  });

  it('during migration a service holding both accepts either form', () => {
    const ctx = createEdgeContext({ secret: SECRET, edgePublicKey: edge.publicKey, principalLimits: LIMITS, serviceName: 'svc-test' });
    const legacy = forward(principal({ scopes: ['trade:read'] }), SECRET, 'DE');
    expect(
      ctx({ headers: { [EDGE_PRINCIPAL_HEADER]: legacy.raw, [EDGE_SIGNATURE_HEADER]: legacy.sig, 'x-intafaced-region': 'DE' } }).principal,
    ).not.toBeNull();
    const modern = signed();
    expect(
      ctx({ headers: { [EDGE_PRINCIPAL_HEADER]: modern.raw, [EDGE_SIGNATURE_HEADER]: modern.sig, 'x-intafaced-region': 'DE' } }).principal,
    ).not.toBeNull();
  });

  it('a legacy principal that carries an issue-time field still verifies, with that field dropped from the claims', () => {
    const wire = JSON.parse(encodePrincipal(principal({ scopes: ['trade:read'] }))) as Record<string, unknown>;
    wire.iat = Math.floor(Date.now() / 1000);
    const raw = JSON.stringify(wire);
    const sig = signPrincipalHeader(raw, SECRET, 'DE');
    const got = verifyForwardedPrincipal(raw, sig, SECRET, new Date(), 'DE');
    expect(got.rejected).toBeNull();
    expect(got.principal?.scopes).toEqual(['trade:read']);
    expect(got.principal).not.toHaveProperty('iat');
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
      expect(verifyForwardedPrincipal(raw, sig, trust, new Date(), 'DE')).toEqual({ principal: null, rejected: 'unconfigured' });
    }
  });

  it('the legacy secret path does not need lifetime or skew', () => {
    const f = forward(principal({ scopes: ['trade:read'] }), SECRET, 'DE');
    expect(verifyForwardedPrincipal(f.raw, f.sig, { hmacSecret: SECRET }, new Date(), 'DE').rejected).toBeNull();
  });

  it('encodeForwardedPrincipal refuses a missing or invalid lifetime with a stable code', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as EdgeTrustError).code;
      }
      return null;
    };
    expect(code(() => encodeForwardedPrincipal(principal(), undefined as never))).toBe(EDGE_PRINCIPAL_LIMITS_REQUIRED);
    expect(code(() => encodeForwardedPrincipal(principal(), 0))).toBe(EDGE_PRINCIPAL_LIMITS_INVALID);
    expect(code(() => encodeForwardedPrincipal(principal(), 1.5))).toBe(EDGE_PRINCIPAL_LIMITS_INVALID);
    expect(code(() => encodeForwardedPrincipal(principal(), -5))).toBe(EDGE_PRINCIPAL_LIMITS_INVALID);
  });

  it('createEdgeContext with a public key refuses to boot without valid principalLimits, with a stable code', () => {
    const boot = (principalLimits?: unknown) => {
      try {
        createEdgeContext({ edgePublicKey: edge.publicKey, principalLimits: principalLimits as never, serviceName: 'svc-test' });
      } catch (e) {
        expect(e).toBeInstanceOf(EdgeTrustError);
        return (e as EdgeTrustError).code;
      }
      return null;
    };
    expect(boot(undefined)).toBe(EDGE_PRINCIPAL_LIMITS_REQUIRED);
    expect(boot({ maxLifetimeSeconds: 60 })).toBe(EDGE_PRINCIPAL_LIMITS_REQUIRED);
    expect(boot({ maxLifetimeSeconds: 60, clockSkewSeconds: 0 })).toBe(EDGE_PRINCIPAL_LIMITS_INVALID);
    expect(boot({ maxLifetimeSeconds: 1.5, clockSkewSeconds: 5 })).toBe(EDGE_PRINCIPAL_LIMITS_INVALID);
    expect(boot(LIMITS)).toBeNull();
  });

  it('a legacy-secret-only service boots without principalLimits', () => {
    expect(() => createEdgeContext({ secret: SECRET, serviceName: 'svc-test' })).not.toThrow();
  });
});
