import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService, AuthError } from './auth-service.js';
import { reserveAttempt, type Reservation } from './attempt-lockout.js';
import { RankService } from '../rank/rank-service.js';
import { matchTotpStep, totp } from './totp.js';
import { indexOfVerifiedRecoveryCode } from './passwords.js';

const TEST_MFA = {} as Reservation<'mfa'>;

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const PASSWORD = 'correct horse battery staple';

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

function totpNext(secret: string): string {
  const counter = Math.floor(Date.now() / 1000 / 30);
  return totp(secret, { at: new Date((counter + 1) * 30 * 1000) });
}

function wrongCode(secret: string): string {
  for (let n = 0; n < 1_000_000; n++) {
    const code = String(n).padStart(6, '0');
    if (matchTotpStep(secret, code) === null) return code;
  }
  throw new Error('unreachable');
}

async function authRejection(promise: Promise<unknown>): Promise<AuthError> {
  const outcome = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(outcome).toBeInstanceOf(AuthError);
  return outcome as AuthError;
}

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('attempt lockout (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const keyMaterial = randomBytes(32).toString('base64');
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, keyMaterial, undefined, undefined, 25);
  const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
  auth.useLogger({ warn: (obj, msg) => void warnings.push({ obj, msg }) });
  await rank.seedTiers();

  let counter = 0;
  const unique = () => `lk${process.pid}x${++counter}`;

  const register = async () => {
    const handle = unique();
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
    return { handle, ...session };
  };
  const enrolTotp = async (userId: string) => {
    const { secret, recoveryCodes } = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
    await auth.confirmTotpEnrolment(userId, PASSWORD_SESSION, secret, totp(secret));
    return { secret, recoveryCodes };
  };
  const attempts = (userId: string) =>
    db.sql<
      Array<{ kind: string; failures: number; locked_until: Date | null }>
    >`SELECT kind, failures, locked_until FROM auth_attempts WHERE user_id = ${userId} ORDER BY kind`;
  const expireLock = async (userId: string, kind: 'password' | 'mfa') => {
    await db.sql`UPDATE auth_attempts SET locked_until = now() - interval '1 second' WHERE user_id = ${userId} AND kind = ${kind}`;
  };
  const wrongPasswordTimes = async (handle: string, n: number) => {
    for (let i = 0; i < n; i++) {
      await expect(auth.login({ identifier: handle, password: 'wrong password entirely' })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    }
  };

  beforeEach(async () => {
    bus.reset();
    warnings.length = 0;
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('long-run cap on consecutive failures', () => {
    const MIN = 60_000;
    const runAcrossWindows = async (
      userId: string,
      kind: 'mfa' | 'password',
      total: number,
      perWindow: number,
      windowMs: number,
      startMs = new Date('2030-01-01T00:00:00Z').getTime(),
    ) => {
      let at = startMs;
      let last: { lockedForSeconds: number | null } = { lockedForSeconds: null };
      for (let i = 1; i <= total; i++) {
        last = await reserveAttempt(db.sql, userId, kind, new Date(at));
        if (i % perWindow === 0) at += windowMs + MIN;
        else at += 1000;
      }
      return { last, at };
    };

    it('mfa: 4 guesses per window never trips the window lock, but the 20th consecutive failure locks for 24 h', async () => {
      const { userId } = await register();
      const { last: before } = await runAcrossWindows(userId, 'mfa', 19, 4, 600_000);
      expect(before.lockedForSeconds).toBeNull();
      expect((await attempts(userId))[0]).toMatchObject({ kind: 'mfa', locked_until: null });
      const rows19 = await db.sql<
        Array<{ c: number; f: number }>
      >`SELECT consecutive_failures AS c, failures AS f FROM auth_attempts WHERE user_id = ${userId}`;
      expect(rows19[0]).toEqual({ c: 19, f: 3 });

      const t20 = new Date('2031-01-01T00:00:00Z');
      const twentieth = await reserveAttempt(db.sql, userId, 'mfa', t20);
      expect(twentieth.lockedForSeconds).toBe(86_400);

      const lockedUntil = (await attempts(userId))[0]!.locked_until!;
      for (const dt of [MIN, 60 * MIN, 23 * 60 * MIN]) {
        await expect(reserveAttempt(db.sql, userId, 'mfa', new Date(t20.getTime() + dt))).rejects.toMatchObject({
          code: 'auth.too_many_attempts',
        });
      }
      expect((await attempts(userId))[0]!.locked_until!.getTime()).toBe(lockedUntil.getTime());
      const err = await authRejection(reserveAttempt(db.sql, userId, 'mfa', new Date(t20.getTime() + 23 * 60 * MIN)));
      expect(err.details?.retryAfterSeconds).toBe(3600);

      const t21 = new Date(t20.getTime() + 86_401_000);
      expect((await reserveAttempt(db.sql, userId, 'mfa', t21)).lockedForSeconds).toBe(86_400);
    });
  });

  describe('password lockout at login', () => {
    it('locks after 10 wrong passwords, refuses the correct one during the lock, accepts it after expiry', async () => {
      const { handle, userId } = await register();
      await wrongPasswordTimes(handle, 10);
      expect(await attempts(userId)).toMatchObject([{ kind: 'password', failures: 10 }]);

      await expect(auth.login({ identifier: handle, password: 'wrong password entirely' })).rejects.toMatchObject({
        code: 'auth.too_many_attempts',
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD })).rejects.toMatchObject({ code: 'auth.too_many_attempts' });

      await expireLock(userId, 'password');
      await expect(auth.login({ identifier: handle, password: PASSWORD })).resolves.toMatchObject({ userId });
      expect(await attempts(userId)).toEqual([]);
    });
  });

  describe('mfa lockout at login', () => {
    it('locks after 5 wrong codes; a correct code during the lock is refused and consumes neither a TOTP step nor a recovery code', async () => {
      const { handle, userId } = await register();
      const { secret, recoveryCodes } = await enrolTotp(userId);
      const bad = wrongCode(secret);
      for (let i = 0; i < 5; i++) {
        await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: bad })).rejects.toMatchObject({
          code: 'auth.mfa_invalid',
        });
      }
      const good = totpNext(secret);
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: good })).rejects.toMatchObject({
        code: 'auth.too_many_attempts',
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! })).rejects.toMatchObject({
        code: 'auth.too_many_attempts',
      });
      const user = await db.sql<Array<{ totp_last_step: string | null; recovery_code_hashes: unknown }>>`
        SELECT totp_last_step, recovery_code_hashes FROM users WHERE id = ${userId}`;
      const hashes = user[0]!.recovery_code_hashes as string[];
      expect(await indexOfVerifiedRecoveryCode(TEST_MFA, hashes, recoveryCodes[0]!)).toBeGreaterThanOrEqual(0);
      expect(hashes).toHaveLength(recoveryCodes.length);

      expect((await attempts(userId)).map((r) => r.kind)).toEqual(['mfa']);

      await expireLock(userId, 'mfa');
      const session = await auth.login({ identifier: handle, password: PASSWORD, totpCode: good });
      expect(session.userId).toBe(userId);
      expect(await attempts(userId)).toEqual([]);
    });
  });

  describe('regression: the TOTP owner is not trapped after a password lock', () => {
    it('correct password with no code, then with the code, both work after the password lock expires; the correct password resets the counter', async () => {
      const { handle, userId } = await register();
      const { secret } = await enrolTotp(userId);
      await wrongPasswordTimes(handle, 10);
      await expect(auth.login({ identifier: handle, password: PASSWORD })).rejects.toMatchObject({ code: 'auth.too_many_attempts' });
      await db.sql`UPDATE auth_attempts SET consecutive_failures = 101, locked_until = now() - interval '1 second' WHERE user_id = ${userId} AND kind = 'password'`;

      await expect(auth.login({ identifier: handle, password: PASSWORD })).rejects.toMatchObject({ code: 'auth.mfa_required' });
      expect((await attempts(userId)).filter((r) => r.kind === 'password')).toEqual([]);
      const session = await auth.login({ identifier: handle, password: PASSWORD, totpCode: totpNext(secret) });
      expect(session.userId).toBe(userId);
      expect(await attempts(userId)).toEqual([]);
    });
  });

  describe('step-up mirrors login', () => {
    it('20 parallel wrong guesses verify at most 5, lock the account, and a valid code is then refused unconsumed', async () => {
      const { userId, sessionId } = await register();
      const { secret } = await enrolTotp(userId);
      const bad = wrongCode(secret);
      const results = await Promise.allSettled(Array.from({ length: 20 }, () => auth.stepUp({ userId, sessionId, totpCode: bad })));
      const codes = results.map((r) => (r.status === 'rejected' ? (r.reason as AuthError).code : 'fulfilled'));
      expect(codes.filter((c) => c === 'auth.mfa_invalid')).toHaveLength(5);
      expect(codes.filter((c) => c === 'auth.too_many_attempts')).toHaveLength(15);
      expect(await attempts(userId)).toMatchObject([{ kind: 'mfa', failures: 5 }]);

      const good = totpNext(secret);
      await expect(auth.stepUp({ userId, sessionId, totpCode: good })).rejects.toMatchObject({ code: 'auth.too_many_attempts' });
      await expireLock(userId, 'mfa');
      const elevated = await auth.stepUp({ userId, sessionId, totpCode: good });
      expect(elevated.scopes).toContain('trade:withdraw');
      expect(await attempts(userId)).toEqual([]);
    });
  });

  describe('undecryptable TOTP secret', () => {
    const corrupt = async (userId: string) => {
      await db.sql`UPDATE users SET totp_secret = 'enc:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE id = ${userId}`;
    };

    it('a valid recovery code still logs in, with one structured warn and no secret material', async () => {
      const { handle, userId } = await register();
      const { recoveryCodes } = await enrolTotp(userId);
      await corrupt(userId);
      const session = await auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! });
      expect(session.userId).toBe(userId);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.msg).toBe('identity.totp_secret_undecryptable');
      expect(warnings[0]!.obj).toEqual({ userId });
    });
  });
}
