import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { type SecurityProtectionId } from '@intafaced/contracts/notify-security-page-procedures';
import { MemorySecurityCheckBook } from './book.js';
import { securityPageRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'security-page-edge-secret-value-0123456789';
const FOUNDER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

const visitor = () => edgeContext({ headers: {}, id: 'req-anon-security' });
function founder(scopes = ['admin:read', 'admin:write']) {
  const raw = encodePrincipal({
    sub: FOUNDER,
    userId: FOUNDER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'none',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-founder-security',
  });
}

function harness(on = true) {
  let now = NOW;
  const book = new MemorySecurityCheckBook();
  const router = () => securityPageRouter({ book, on, now: () => now });
  const shown = async () => (await router().createCaller(visitor()).read()).protections.map((p) => p.id);
  const report = (check: SecurityProtectionId, result: 'pass' | 'fail', observedAt: Date, source = 'TEST check run') =>
    router().createCaller(founder()).record({ check, result, observedAt: observedAt.toISOString(), source });
  return { book, shown, report, router, at: (instant: Date) => (now = instant) };
}

const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

describe('a check reports its reading', () => {
  it('is a founder call: a visitor or a reader cannot report', async () => {
    const h = harness();
    const input = { check: 'tls-inbound' as const, result: 'pass' as const, observedAt: ago(60).toISOString(), source: 'TEST' };
    await expect(h.router().createCaller(visitor()).record(input)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      h
        .router()
        .createCaller(founder(['admin:read']))
        .record(input),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await h.shown()).toEqual([]);
  });

  it('refuses a reading from the future, so a check cannot hold a protection up ahead of time', async () => {
    const h = harness();
    await expect(h.report('tls-inbound', 'pass', new Date(NOW.getTime() + 120_000))).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'notify.security_reading_future',
    });
    expect(await h.shown()).toEqual([]);
  });
});
