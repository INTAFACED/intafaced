import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { unlinkSigninMethod } from './signin-methods.js';
import { softPasskey } from './soft-passkey.testkit.js';
import { totp } from './totp.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-owner-proof-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));
const me = { mfa: true, privileged: false };

if (!(await postgresAvailable(URL))) {
  describe.skip('owner proof (Postgres unavailable)', () => {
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
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' },
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });

  let n = 0;
  async function passwordless() {
    const handle = `op${process.pid}x${++n}`;
    const key = softPasskey();
    const { userId } = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
    await db.sql`UPDATE users SET email_verified_at = now(), webauthn_creds = ${db.sql.json([key.stored] as never)} WHERE id = ${userId}`;
    await unlinkSigninMethod(db.sql, userId, 'password');
    return {
      handle,
      userId,
      key,
      signedIn: async () => key.assert((await auth.startOwnerProof(userId)).challenge),
      signedOut: async () => key.assert((await auth.startWebauthnAuthentication(handle)).challenge),
    };
  }
  const frozen = async (userId: string) => (await auth.selfFreezeStatus(userId)).frozen;

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
    auth.usePasswordResetMail({ async send() {} });
    auth.usePasswordResetPolicy({ subjectKey: 'test-only-flow-subject-key-0123456789abcdef' });
    auth.useLoginCodePolicy({ codeTtlSeconds: 600, maxAttempts: 3 });
    auth.useMfaResetWait(3600);
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('an account with no password', () => {
    it('confirms a change to its step-up extras, once per challenge', async () => {
      const a = await passwordless();
      const { challenge } = await auth.startOwnerProof(a.userId);
      await expect(auth.confirmOwner({ userId: a.userId, actor: me, passkey: a.key.assert(challenge) })).resolves.toBeUndefined();
      await expect(auth.confirmOwner({ userId: a.userId, actor: me, passkey: a.key.assert(challenge) })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    });

    it('resets a lost authenticator: the passkey starts it, and a passkey sign-in completes it only after the wait', async () => {
      const a = await passwordless();
      const app = await auth.startTotpEnrolment(a.userId, { ...me, stepUpVerified: true });
      await auth.confirmTotpEnrolment(a.userId, { ...me, stepUpVerified: true }, app.secret, totp(app.secret));
      const hasApp = async () =>
        (await db.sql<Array<{ on: boolean }>>`SELECT totp_secret IS NOT NULL AS on FROM users WHERE id = ${a.userId}`)[0]!.on;

      const started = await auth.mfaResetStart({ identifier: a.handle, passkey: await a.signedOut() });
      if (started.state !== 'code_sent') throw new Error('expected a code');
      const [mail] = await db.sql<Array<{ code: string }>>`
        SELECT code FROM mail_outbox WHERE user_id = ${a.userId} AND purpose = 'mfa-reset-code'`;
      await auth.mfaResetConfirm({ resetId: started.resetId, code: mail!.code });

      await auth.confirmWebauthnAuthentication(a.handle, await a.signedOut());
      expect(await hasApp()).toBe(true);
      await db.sql`UPDATE mfa_resets SET waiting_since = now() - interval '2 hours', completes_at = now() - interval '1 hour'
        WHERE id = ${started.resetId}`;
      await auth.confirmWebauthnAuthentication(a.handle, await a.signedOut());
      expect(await hasApp()).toBe(false);
    });
  });

  // Catches: a new account without a password that its owner can't stop, and a code that stops somebody else's.
  it('lets whoever has neither a password nor a passkey stop everything with a mailed code, and nobody else', async () => {
    auth.useLoginCodePolicy({
      codeTtlSeconds: 600,
      maxAttempts: 3,
      resendSeconds: 60,
      requestMax: 20,
      requestWindowSeconds: 3600,
      sourceRequestMax: 100,
    });
    const made = async (password: boolean) => {
      const handle = `mp${process.pid}x${++n}`,
        email = `${handle}@example.com`;
      const { userId } = await auth.register({ handle, email, password: PASSWORD });
      await db.sql`UPDATE users SET email_verified_at = now(), password_set = ${password} WHERE id = ${userId}`;
      const code = async () => {
        const { flowId } = await auth.loginCodeRequest({ identifier: email, mayJoin: () => true });
        const [mail] = await db.sql<Array<{ code: string }>>`SELECT code FROM mail_outbox WHERE flow_id = ${flowId}`;
        return { flowId, code: mail!.code };
      };
      return { userId, email, code };
    };
    const freeze = (userId: string, proof: { flowId: string; code: string }) =>
      auth.selfFreeze({ userId, actor: me, reason: 'personal', ...proof });
    const [a, b, c] = [await made(false), await made(false), await made(true)];

    // Another person's code, and one for an account with a password of its own.
    await expect(freeze(a.userId, await b.code())).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    await expect(freeze(c.userId, await c.code())).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    // With a passkey the passkey is asked for.
    await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([softPasskey().stored] as never)} WHERE id = ${b.userId}`;
    await expect(freeze(b.userId, await b.code())).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    // A wrong code, and the right one once.
    const mine = await a.code();
    await expect(freeze(a.userId, { ...mine, code: mine.code === '000000' ? '000001' : '000000' })).rejects.toMatchObject({
      code: 'auth.code_invalid',
    });
    for (const one of [a, b, c]) expect(await frozen(one.userId)).toBe(false);
    await expect(freeze(a.userId, mine)).resolves.toMatchObject({ frozen: true });
    await expect(freeze(a.userId, mine)).rejects.toMatchObject({ code: 'auth.code_invalid' });
  });

  it("refuses another person's passkey, a sign-in answer and an answer to another person's challenge", async () => {
    const a = await passwordless();
    const b = await passwordless();
    const { challenge } = await auth.startOwnerProof(a.userId);
    for (const passkey of [b.key.assert(challenge), await a.signedOut(), await b.signedIn()]) {
      await expect(auth.selfFreeze({ userId: a.userId, actor: me, reason: 'temporary', passkey })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    }
    await expect(auth.confirmWebauthnAuthentication(a.handle, await a.signedIn())).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
    expect(await frozen(a.userId)).toBe(false);
  });
}
