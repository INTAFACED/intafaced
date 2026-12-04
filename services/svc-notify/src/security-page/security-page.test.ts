import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { SECURITY_PROTECTIONS, type SecurityProtectionId } from '@intafaced/contracts/notify-security-page-procedures';
import { MemorySecurityCheckBook } from './book.js';
import { securityPageRouter } from './router.js';

/**
 * The Security page: each post-quantum protection is listed only while its live check passes. For every
 * protection: hidden with no reading, shown once its check passes, hidden again when the check goes red, and hidden once
 * a pass is older than the check's bound. The page lists nothing while it is off.
 */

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
    expiresAt: new Date(Date.now() + 60_000),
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
const ALL = SECURITY_PROTECTIONS.map((p) => p.id);

describe('the Security page lists a protection only while its live check passes', () => {
  it('lists nothing before any check has reported', async () => {
    expect(await harness().shown()).toEqual([]);
  });

  for (const protection of SECURITY_PROTECTIONS) {
    describe(protection.id, () => {
      it('is hidden while its check is missing, shown when it passes, and only it is shown', async () => {
        const h = harness();
        expect(await h.shown()).not.toContain(protection.id);
        await h.report(protection.id, 'pass', ago(60));
        expect(await h.shown()).toEqual([protection.id]);
      });

      it('is hidden when its check goes red, and shown again when it passes again', async () => {
        const h = harness();
        await h.report(protection.id, 'pass', ago(120));
        await h.report(protection.id, 'fail', ago(60));
        expect(await h.shown()).toEqual([]);
        await h.report(protection.id, 'pass', ago(30));
        expect(await h.shown()).toEqual([protection.id]);
      });

      it('is hidden when its newest check is red, even though an older one passed', async () => {
        const h = harness();
        await h.report(protection.id, 'fail', ago(60));
        await h.report(protection.id, 'pass', ago(600));
        expect(await h.shown()).toEqual([]);
      });

      it(`is hidden once its last pass is older than ${protection.maxAgeSeconds} seconds`, async () => {
        const h = harness();
        await h.report(protection.id, 'pass', ago(protection.maxAgeSeconds));
        expect(await h.shown()).toEqual([protection.id]);
        h.at(new Date(NOW.getTime() + 1000));
        expect(await h.shown()).toEqual([]);
      });
    });
  }

  it('lists every protection whose check passes, in the page order, with when it was checked', async () => {
    const h = harness();
    for (const id of [...ALL].reverse()) await h.report(id, 'pass', ago(60));
    await h.report('passkeys-mldsa', 'fail', ago(10));
    const page = await h.router().createCaller(visitor()).read();
    expect(page.protections.map((p) => p.id)).toEqual(ALL.filter((id) => id !== 'passkeys-mldsa'));
    expect(page.protections[0]).toEqual({ id: 'tls-inbound', checkedAt: ago(60).toISOString() });
  });

  it('while the page is off, refuses with its code and lists nothing, though the checks keep reporting', async () => {
    const h = harness(false);
    await h.report('tls-inbound', 'pass', ago(60));
    await expect(h.router().createCaller(visitor()).read()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'notify.security_page_off',
    });
    expect(await h.book.latest()).toHaveLength(1);
  });
});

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

  it('replays the same reading as one row, and refuses a different result at the same instant', async () => {
    const h = harness();
    await h.report('tls-inbound', 'pass', ago(60));
    await expect(h.report('tls-inbound', 'pass', ago(60))).resolves.toMatchObject({ result: 'pass' });
    await expect(h.report('tls-inbound', 'fail', ago(60))).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'notify.security_reading_conflict',
    });
    expect(await h.shown()).toEqual(['tls-inbound']);
  });

  it('refuses a reading from the future, so a check cannot hold a protection up ahead of time', async () => {
    const h = harness();
    await expect(h.report('tls-inbound', 'pass', new Date(NOW.getTime() + 120_000))).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'notify.security_reading_future',
    });
    expect(await h.shown()).toEqual([]);
  });

  it('refuses a check the page does not know', async () => {
    const h = harness();
    await expect(
      h
        .router()
        .createCaller(founder())
        .record({ check: 'unknown-check' as never, result: 'pass', observedAt: ago(1).toISOString(), source: 'x' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
