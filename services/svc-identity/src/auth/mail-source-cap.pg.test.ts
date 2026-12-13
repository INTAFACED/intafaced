import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { AuthService } from './auth-service.js';
import { requestIpAls } from './auth-service-ip.js';
import { stubActionApprovals } from './privileged-dual-control.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const PASSWORD = 'a long enough test passphrase 2026';
const SUBJECT_KEY = 'test-only-flow-subject-key-0123456789abcdef';
const T0 = Date.parse('2026-12-02T04:00:00.000Z');
const WINDOW_SECONDS = 3600;

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const anonContext: Context = { principal: null, service: null, region: 'DE', requestId: 'req-mail-source-cap' };

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('mail per-source cap (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_mail_source',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const router = createIdentityRouter(auth, rank, { registrationOpen: true, actionApprovals: stubActionApprovals() });
  const anon = () => router.createCaller(anonContext);
  const asUser = async (accessToken: string) => {
    const principal = await verifyAccessToken(accessToken, tokenConfig);
    return router.createCaller({ principal, service: null, region: 'DE', requestId: 'req-mail-source-cap' });
  };
  const from = <T>(address: string | undefined, fn: () => Promise<T>) => requestIpAls.run(address, fn);

  const sent: Array<{ email: string; code: string; pin?: string; purpose?: string }> = [];
  const mail = {
    async send(message: { email: string; code: string; pin?: string; purpose?: string }) {
      sent.push(message);
    },
  };

  let nowMs = T0;
  let counter = 0;
  const unique = () => `ms${process.pid}x${++counter}`;
  const saved: Record<string, string | undefined> = {};
  const SCREENING_ENV = [
    'INTAFACED_SANCTIONS_REGIONS',
    'INTAFACED_SANCTIONS_LIST_SOURCE',
    'INTAFACED_SCREENING_FAIL_CLOSED',
    'APP_ENV',
    'INTAFACED_UNSIGNED_SANCTIONS_ROWS',
  ];

  const newAddress = () => `${unique()}@example.com`;

  const register = async () => {
    const handle = unique();
    const email = `${handle}@example.com`;
    const session = await auth.register({ handle, email, password: PASSWORD });
    return { handle, email, ...session };
  };

  const refusal = async (promise: Promise<unknown>) => {
    const err = (await promise.then(
      () => undefined,
      (e: unknown) => e,
    )) as { code?: string; message?: string; cause?: { code?: string; details?: { retryAfterSeconds?: number } } } | undefined;
    expect(err).toBeDefined();
    return {
      trpc: err!.code,
      code: err!.cause?.code,
      message: err!.message,
      retryAfterSeconds: err!.cause?.details?.retryAfterSeconds,
    };
  };

  const emailConfirmPolicy = (sourceRateMax: number | undefined) => ({
    mail,
    ttlSeconds: 900,
    rateMax: 10,
    rateWindowSeconds: WINDOW_SECONDS,
    sourceRateMax,
    resendSeconds: 30,
    codeMaxAttempts: 3,
    subjectKey: SUBJECT_KEY,
  });

  const loginCodePolicy = (sourceRequestMax: number | undefined) => ({
    codeTtlSeconds: 600,
    maxAttempts: 3,
    resendSeconds: 60,
    requestMax: 10,
    requestWindowSeconds: WINDOW_SECONDS,
    sourceRequestMax,
  });

  const resetPolicy = (sourceRequestMax: number | undefined) => ({
    maxAttempts: 3,
    requestMax: 10,
    requestWindowSeconds: WINDOW_SECONDS,
    sourceRequestMax,
    subjectKey: SUBJECT_KEY,
    notifyUnknown: false,
  });

  beforeAll(() => {
    for (const k of SCREENING_ENV) saved[k] = process.env[k];
    process.env.INTAFACED_SANCTIONS_REGIONS = 'KP:TEST fixture';
    process.env.INTAFACED_SANCTIONS_LIST_SOURCE = 'TEST fixture for mail-source-cap';
    process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'off';
    process.env.APP_ENV = 'test';
    process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';
  });

  beforeEach(async () => {
    bus.reset();
    sent.length = 0;
    nowMs = T0;
    auth.usePasswordResetMail(mail);
    auth.usePasswordResetTtl(900);
    auth.usePasswordResetPolicy(resetPolicy(2));
    auth.useEmailConfirmation(emailConfirmPolicy(2));
    auth.useLoginCodePolicy(loginCodePolicy(2));
    auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));
    auth.usePasswordResetClock(() => new Date(nowMs));
    auth.useEmailConfirmationClock(() => new Date(nowMs));
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    for (const k of SCREENING_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await db.drop();
  });

  describe('per-source cap on mail-sending doors', () => {
    it('caps sign-up requests across distinct targets from one caller, includes resends, and isolates other callers', async () => {
      const callerA = '203.0.113.10';
      const callerB = '198.51.100.11';

      await from(callerA, () => anon().auth.loginCodeRequest({ identifier: newAddress() }));
      nowMs += 10_000;
      await from(callerA, () => anon().auth.loginCodeRequest({ identifier: newAddress() }));
      nowMs += 10_000;

      const capped = await from(callerA, () => refusal(anon().auth.loginCodeRequest({ identifier: newAddress() })));
      expect(capped).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.too_many_attempts' });
      expect(capped.retryAfterSeconds).toBe(WINDOW_SECONDS - 20);

      const mapped = await from(`::ffff:${callerA}`, () => refusal(anon().auth.loginCodeRequest({ identifier: newAddress() })));
      expect(mapped).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.too_many_attempts' });
      expect(sent).toHaveLength(2);

      const started = await from(callerB, () => anon().auth.loginCodeRequest({ identifier: newAddress() }));
      nowMs += 61_000;
      await from(callerB, () => anon().auth.loginCodeResend({ flowId: started.flowId }));
      const callerBCapped = await from(callerB, () => refusal(anon().auth.loginCodeRequest({ identifier: newAddress() })));
      expect(callerBCapped).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.too_many_attempts' });
      expect(sent).toHaveLength(4);

      nowMs = T0 + WINDOW_SECONDS * 1000 + 1_000;
      await expect(from(callerA, () => anon().auth.loginCodeRequest({ identifier: newAddress() }))).resolves.toMatchObject({
        accepted: true,
      });

      const attempts = await db.sql`SELECT * FROM mail_source_attempts`;
      expect(attempts).toHaveLength(4);
      expect(JSON.stringify(attempts)).not.toContain(callerA);
      expect(JSON.stringify(attempts)).not.toContain(callerB);
    });

    it('caps email confirmation requests across distinct accounts from one caller', async () => {
      const u1 = await register();
      const u2 = await register();
      const u3 = await register();
      const api1 = await asUser(u1.accessToken);
      const api2 = await asUser(u2.accessToken);
      const api3 = await asUser(u3.accessToken);

      await from('203.0.113.20', () => api1.auth.requestEmailConfirmation());
      nowMs += 5_000;
      await from('203.0.113.20', () => api2.auth.requestEmailConfirmation());
      nowMs += 5_000;

      const capped = await from('203.0.113.20', () => refusal(api3.auth.requestEmailConfirmation()));
      expect(capped).toMatchObject({
        trpc: 'TOO_MANY_REQUESTS',
        code: 'auth.email_confirm_rate_limited',
        retryAfterSeconds: WINDOW_SECONDS - 10,
      });
      expect(sent).toHaveLength(2);

      await expect(from('198.51.100.21', () => api3.auth.requestEmailConfirmation())).resolves.toEqual({ accepted: true });
      expect(sent).toHaveLength(3);
    });

    it('caps login-code requests and resends across distinct targets (known and unknown) from one caller', async () => {
      const u1 = await register();
      const u2 = await register();

      await from('203.0.113.30', () => anon().auth.loginCodeRequest({ identifier: u1.email }));
      nowMs += 10_000;
      await from('203.0.113.30', () => anon().auth.loginCodeRequest({ identifier: 'nobody-here@example.com' }));
      nowMs += 10_000;

      const capped = await from('203.0.113.30', () => refusal(anon().auth.loginCodeRequest({ identifier: u2.email })));
      expect(capped).toMatchObject({
        trpc: 'TOO_MANY_REQUESTS',
        code: 'auth.too_many_attempts',
        retryAfterSeconds: WINDOW_SECONDS - 20,
      });
      expect(sent).toHaveLength(2);

      const flow = await from('198.51.100.31', () => anon().auth.loginCodeRequest({ identifier: u2.email }));
      nowMs += 61_000;
      await from('198.51.100.31', () => anon().auth.loginCodeResend({ flowId: flow.flowId }));
      const resendCapped = await from('198.51.100.31', () => refusal(anon().auth.loginCodeRequest({ identifier: u1.email })));
      expect(resendCapped).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.too_many_attempts' });
    });

    it('caps password-reset and handle-recovery requests across distinct targets from one caller', async () => {
      const u1 = await register();
      const u2 = await register();
      const u3 = await register();

      await from('203.0.113.40', () => anon().auth.requestPasswordReset({ email: u1.email }));
      nowMs += 15_000;
      await from('203.0.113.40', () => anon().auth.requestHandleRecovery({ email: u2.email }));
      nowMs += 15_000;

      const cappedReset = await from('203.0.113.40', () => refusal(anon().auth.requestPasswordReset({ email: u3.email })));
      expect(cappedReset).toMatchObject({
        trpc: 'TOO_MANY_REQUESTS',
        code: 'auth.reset_limit',
        retryAfterSeconds: WINDOW_SECONDS - 30,
      });
      const cappedHandle = await from('203.0.113.40', () => refusal(anon().auth.requestHandleRecovery({ email: 'nobody@example.com' })));
      expect(cappedHandle).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.reset_limit' });
      expect(sent).toHaveLength(2);

      await expect(from('198.51.100.41', () => anon().auth.requestPasswordReset({ email: u3.email }))).resolves.toEqual({ accepted: true });
      expect(sent).toHaveLength(3);
    });

    it('refuses every mail-sending door when its owner-set per-source cap is blank', async () => {
      const u = await register();
      const api = await asUser(u.accessToken);

      auth.useEmailConfirmation(emailConfirmPolicy(undefined));
      expect((await from('203.0.113.50', () => refusal(api.auth.requestEmailConfirmation()))).code).toBe('auth.email_confirm_unwired');

      auth.useLoginCodePolicy(loginCodePolicy(undefined));
      expect((await from('203.0.113.50', () => refusal(anon().auth.loginCodeRequest({ identifier: u.email })))).code).toBe(
        'auth.codes_unwired',
      );

      auth.usePasswordResetPolicy(resetPolicy(undefined));
      expect((await from('203.0.113.50', () => refusal(anon().auth.requestPasswordReset({ email: u.email })))).code).toBe(
        'auth.reset_unwired',
      );
      expect((await from('203.0.113.50', () => refusal(anon().auth.requestHandleRecovery({ email: u.email })))).code).toBe(
        'auth.reset_unwired',
      );
      await expect(anon().auth.passwordResetLimits()).resolves.toBeNull();
      expect(sent).toHaveLength(0);
    });

    it('serialises concurrent requests from one caller so a burst cannot overshoot the per-source cap', async () => {
      const caller = '203.0.113.60';
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          from(caller, () =>
            anon()
              .auth.requestPasswordReset({ email: `burst-${i}@example.com` })
              .then(
                () => 'ok' as const,
                (err: { cause?: { code?: string } }) => err.cause?.code ?? 'err',
              ),
          ),
        ),
      );
      expect(results.filter((r) => r === 'ok')).toHaveLength(2);
      expect(results.filter((r) => r === 'auth.reset_limit')).toHaveLength(6);
    });
  });
}
