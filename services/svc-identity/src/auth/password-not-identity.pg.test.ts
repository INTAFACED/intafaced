import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { MAIL_RETRY_CAP, MAIL_RETRY_FIRST_WAIT_MS } from './password-reset.js';
import { stubActionApprovals } from './privileged-dual-control.js';
import { createIdentityRouter } from '../router.js';
import { useBreachedPasswords } from './passwords.js';
import { RankService } from '../rank/rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const OLD = 'correct horse battery staple';
const NEW = 'a brand new passphrase 2026';
const RESET_TTL_SECONDS = 900;
const POLICY = {
  maxAttempts: 3,
  requestMax: 2,
  requestWindowSeconds: 3600,
  sourceRequestMax: 100,
  subjectKey: 'test-only-flow-subject-key-0123456789abcdef',
  notifyUnknown: false,
} as const;
const T0 = Date.parse('2026-10-17T02:00:00.000Z');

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

const anonContext: Context = { principal: null, service: null, region: 'DE', requestId: 'req-reset' };

const available = await postgresAvailable(URL);

if (!available) {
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
  const router = createIdentityRouter(auth, rank, { registrationOpen: true, directRegister: true, actionApprovals: stubActionApprovals() });
  const anon = () => router.createCaller(anonContext);

  const sent: Array<{ email: string; code: string; expiresAt: Date; purpose?: string; handle?: string }> = [];
  let failSend = false;
  let nowMs = T0;
  const mail = {
    async send(message: { email: string; code: string; expiresAt: Date; purpose?: string; handle?: string }) {
      sent.push(message);
      if (failSend) throw new Error('mail transport lost the reply');
    },
  };

  let counter = 0;
  const unique = () => `pi${process.pid}x${++counter}`;

  const register = async () => {
    const handle = unique();
    const email = `${handle}@example.com`;
    const session = await auth.register({ handle, email, password: OLD });
    return { handle, email, ...session };
  };
  const hashOf = async (userId: string) =>
    (await db.sql<Array<{ password_hash: string }>>`SELECT password_hash FROM users WHERE id = ${userId}`)[0]!.password_hash;
  const refusal = async (promise: Promise<unknown>) => {
    const err = (await promise.then(
      () => undefined,
      (e: unknown) => e,
    )) as { code?: string; message?: string; cause?: { code?: string } } | undefined;
    expect(err).toBeDefined();
    return { trpc: err!.code, code: err!.cause?.code, message: err!.message };
  };

  beforeEach(async () => {
    bus.reset();
    sent.length = 0;
    failSend = false;
    nowMs = T0;
    auth.usePasswordResetMail(mail);
    auth.usePasswordResetTtl(RESET_TTL_SECONDS);
    auth.usePasswordResetPolicy(POLICY);
    auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));
    auth.usePasswordResetPolicy(POLICY);
    auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));
    auth.usePasswordResetClock(() => new Date(nowMs));
    useBreachedPasswords(null);
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    useBreachedPasswords(null);
    await db.drop();
  });

  describe('password is not the account name (I-signin-sessions-04)', () => {

    it('refuses a too-short password at register with the typed auth.password_policy, not a raw WeakPasswordError', async () => {
      const handle = `short${Date.now()}`;
      await expect(auth.register({ handle, email: `${handle}@example.com`, password: 'abc', region: 'DE' })).rejects.toMatchObject({
        code: 'auth.password_policy',
      });
      expect(await db.sql`SELECT count(*)::int AS n FROM users WHERE handle = ${handle}`).toEqual([{ n: 0 }]);
    });


  });


  describe('the "your password was changed" notice (I-signin-sessions-08)', () => {
    const notices = (email: string) => sent.filter((m) => m.email === email && m.purpose === 'password-changed');
    const proved = async (userId: string) => db.sql`UPDATE users SET email_verified_at = ${new Date(T0)} WHERE id = ${userId}`;




    it('retries a notice that keeps failing on a doubling wait, never ahead of fresh mail, and gives up at the cap', async () => {
      const user = await register();
      await proved(user.userId);
      auth.useMailRelayTrigger(undefined);
      failSend = true;
      await auth.changePassword({
        userId: user.userId,
        sessionId: user.sessionId,
        actor: { delegated: false, privileged: false, mfa: false },
        currentPassword: OLD,
        newPassword: NEW,
      });
      await auth.drainMailOutbox();
      expect(notices(user.email)).toHaveLength(1);

      const other = await register();
      await proved(other.userId);
      failSend = false;
      await anon().auth.requestPasswordReset({ email: other.email });
      await auth.drainMailOutbox();
      await auth.drainMailOutbox();
      expect(sent.filter((m) => m.email === other.email).map((m) => m.purpose)).toEqual(['password-reset']);
      expect(notices(user.email)).toHaveLength(1);

      failSend = true;
      for (let failed = 1; failed < MAIL_RETRY_CAP; failed += 1) {
        const wait = MAIL_RETRY_FIRST_WAIT_MS * 2 ** (failed - 1);
        nowMs += wait - 1_000;
        await auth.drainMailOutbox();
        expect(notices(user.email)).toHaveLength(failed);
        nowMs += 1_000;
        await auth.drainMailOutbox();
        expect(notices(user.email)).toHaveLength(failed + 1);
      }
      nowMs += 30 * 24 * 3_600_000;
      await auth.drainMailOutbox();
      expect(notices(user.email)).toHaveLength(MAIL_RETRY_CAP);
      expect(
        await db.sql`SELECT status, failed_sends FROM mail_outbox WHERE purpose = 'password-changed' AND user_id = ${user.userId}`,
      ).toEqual([{ status: 'unknown', failed_sends: MAIL_RETRY_CAP }]);
    });

  });
}
