import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import {
  SERVICE_BODY_DIGEST_HEADER,
  SERVICE_CALL_MAX_SKEW_SECONDS,
  SERVICE_HEADER,
  ServiceAuthError,
  serviceAuthHeaders,
  serviceAuthHeadersForBody,
  serviceBodyDigest,
  serviceCallPreimage,
  signServiceCall,
  signServiceCallWithBody,
  verifyServiceCall,
  verifyServiceHeaders,
  type ServiceRawBody,
} from './service-auth.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a'.repeat(32);

const nowSec = () => Math.floor(TEST_NOW_MS / 1000);

const BODY = JSON.stringify({
  idempotencyKey: 'k-1',
  module: 'trade',
  entries: [
    { account: 'user:available', direction: 'debit', amount: '10.000000000000000001' },
    { account: 'hold:order', direction: 'credit', amount: '10.000000000000000001' },
  ],
});

const bytes = (body: string): ServiceRawBody => ({ retained: true, bytes: Buffer.from(body, 'utf8') });
const NOT_RETAINED: ServiceRawBody = { retained: false };

describe('service credentials — body binding (L2-6)', () => {
  it('refuses a valid signature replayed over a mutated body', () => {
    const headers = serviceAuthHeadersForBody('svc-trade', SECRET, BODY);

    const tampered = BODY.replace('10.000000000000000001', '99999.000000000000000001');
    expect(tampered).not.toBe(BODY);

    for (const mode of ['accept-both', 'require'] as const) {
      expect(verifyServiceHeaders(headers, SECRET, { rawBody: bytes(tampered), mode })).toEqual({
        service: null,
        rejected: 'body-mismatch',
        scheme: null,
      });
    }
  });

  it('refuses a digest header swapped for one the signature does not cover', () => {
    const headers = serviceAuthHeadersForBody('svc-trade', SECRET, BODY);
    const swapped = { ...headers, [SERVICE_BODY_DIGEST_HEADER]: serviceBodyDigest('{}') };

    expect(verifyServiceHeaders(swapped, SECRET, { rawBody: bytes('{}'), mode: 'require' })).toEqual({
      service: null,
      rejected: 'bad-signature',
      scheme: null,
    });
  });
});

describe('service credentials — canonical framing', () => {
  it('is injective even when a service name contains the delimiters and a fake length prefix', () => {
    const d1 = serviceBodyDigest('one');
    const d2 = serviceBodyDigest('two');

    const triples: Array<[string, number, string]> = [
      ['svc-trade', 1, d1],
      ['svc-trade', 11, d1],
      ['svc-trad', 1, d1],
      ['svc-trade', 1, d2],
      ['svc\ntrade', 1, d1],
      ['svc-trade\n1', 1, d1],
      [`svc\n1\n${d1}`, 1, d1],
      [`9:svc-trade\n1:1\n64:${d1}`, 1, d1],
      ['', 1, d1],
      ['café', 1, d1],
      ['café', 1, d1],
    ];

    const preimages = triples.map(([s, t, d]) => serviceCallPreimage(s, t, d));
    expect(new Set(preimages).size).toBe(triples.length);
  });
});

describe('service credentials — the migration path', () => {
  it('require fails closed when the verifier never kept the bytes', () => {
    const modern = serviceAuthHeadersForBody('svc-trade', SECRET, BODY);

    expect(verifyServiceHeaders(modern, SECRET, { rawBody: NOT_RETAINED, mode: 'require' })).toEqual({
      service: null,
      rejected: 'body-unavailable',
      scheme: null,
    });
  });

  it('cannot downgrade a captured v2 call to v1 by stripping the digest header', () => {
    const modern = serviceAuthHeadersForBody('svc-trade', SECRET, BODY);
    const { [SERVICE_BODY_DIGEST_HEADER]: _stripped, ...downgraded } = modern;

    expect(verifyServiceHeaders(downgraded, SECRET, { rawBody: bytes('{}'), mode: 'accept-both' })).toEqual({
      service: null,
      rejected: 'bad-signature',
      scheme: null,
    });
  });
});

describe('service credentials — the attack this closes', () => {
  it('refuses a valid signature reused under a different service name', () => {
    for (const headers of [serviceAuthHeaders('svc-agents', SECRET), serviceAuthHeadersForBody('svc-agents', SECRET, BODY)]) {
      const stolen = { ...headers, [SERVICE_HEADER]: 'svc-trade' };

      expect(verifyServiceHeaders(stolen, SECRET, { rawBody: bytes(BODY) })).toEqual({
        service: null,
        rejected: 'bad-signature',
        scheme: null,
      });
    }
  });

  it('refuses non-hex, empty, truncated and over-long signatures without throwing', () => {
    const ts = nowSec();
    const digest = serviceBodyDigest(BODY);
    const good = signServiceCallWithBody('svc-trade', SECRET, ts, digest);

    for (const bad of ['', 'zz', 'not-hex', good.slice(0, -1), good.slice(0, 32), `${good}00`]) {
      const call = () => verifyServiceCall('svc-trade', String(ts), bad, SECRET, { bodyDigest: digest, rawBody: bytes(BODY) });
      expect(call).not.toThrow();
      expect(call().service).toBeNull();
    }
  });
});

describe('service credentials — a body that was announced but never read', () => {
  const UNREAD: ServiceRawBody = { retained: false, unread: true };

  it('refuses an authentic v2 signature in BOTH modes (it may be the empty digest, replayed)', () => {
    const emptySig = serviceAuthHeadersForBody('svc-edge', SECRET, '');
    for (const mode of ['accept-both', 'require'] as const) {
      expect(verifyServiceHeaders(emptySig, SECRET, { rawBody: UNREAD, mode })).toEqual({
        service: null,
        rejected: 'body-unavailable',
        scheme: null,
      });
    }
  });
});

describe('service credentials — replay window', () => {
  it('refuses a captured header once the window has passed', () => {
    const at = new Date(TEST_NOW_MS);
    const headers = serviceAuthHeadersForBody('svc-trade', SECRET, BODY, { now: at });
    const later = new Date(at.getTime() + (SERVICE_CALL_MAX_SKEW_SECONDS + 1) * 1000);

    expect(verifyServiceHeaders(headers, SECRET, { rawBody: bytes(BODY), mode: 'require', now: later })).toEqual({
      service: null,
      rejected: 'stale',
      scheme: null,
    });
  });

  it('refuses a header from too far in the future, not just the past', () => {
    const at = new Date(TEST_NOW_MS);
    const headers = serviceAuthHeadersForBody('svc-trade', SECRET, BODY, {
      now: new Date(at.getTime() + (SERVICE_CALL_MAX_SKEW_SECONDS + 1) * 1000),
    });

    expect(verifyServiceHeaders(headers, SECRET, { rawBody: bytes(BODY), now: at }).rejected).toBe('stale');
  });
});

describe('secret strength', () => {
  it('refuses to sign with a weak or absent secret', () => {
    expect(() => signServiceCall('svc-trade', '', 1)).toThrow(ServiceAuthError);
    expect(() => signServiceCall('svc-trade', 'short', 1)).toThrow(/at least 32/);
    expect(() => signServiceCallWithBody('svc-trade', '', 1, serviceBodyDigest(''))).toThrow(ServiceAuthError);
    expect(() => serviceAuthHeadersForBody('svc-trade', 'short', BODY)).toThrow(/at least 32/);
  });
});
