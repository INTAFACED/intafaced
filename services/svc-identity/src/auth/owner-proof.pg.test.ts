/**
 * An account with no password does with its passkey all five things that once asked for a password: reads why it
 * is frozen and appeals signed out, freezes itself, reports a compromise, changes its step-up extras, and resets a lost
 * authenticator.
 */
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
  /** A TEST account whose password was removed: only its passkey is left. */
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
      /** The answer to a signed-in change's challenge. */
      signedIn: async () => key.assert((await auth.startOwnerProof(userId)).challenge),
      /** The answer to the sign-in page's challenge. */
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
    it.each(['frozen', 'closed'] as const)('reads that it is %s, and proves itself for an appeal, signed out', async (status) => {
      const a = await passwordless();
      await db.sql`UPDATE users SET status = ${status} WHERE id = ${a.userId}`;
      await expect(auth.confirmWebauthnAuthentication(a.handle, await a.signedOut())).rejects.toMatchObject({
        code: 'auth.account_frozen',
        details: { accountState: status },
      });
      await expect(auth.proveAppellant({ identifier: a.handle, passkey: await a.signedOut() })).resolves.toEqual({
        userId: a.userId,
        status,
      });
      // Another passkey learns nothing about the state.
      const { challenge } = await auth.startWebauthnAuthentication(a.handle);
      await expect(auth.confirmWebauthnAuthentication(a.handle, softPasskey().assert(challenge))).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    });

    it('freezes itself at once', async () => {
      const a = await passwordless();
      const passkey = await a.signedIn();
      await expect(auth.selfFreeze({ userId: a.userId, actor: me, reason: 'temporary', passkey })).resolves.toMatchObject({
        changed: true,
      });
      expect(await frozen(a.userId)).toBe(true);
    });

    it('reports that it is compromised', async () => {
      const a = await passwordless();
      const opened = await auth.startCompromise({ userId: a.userId, actor: me, passkey: await a.signedIn() });
      expect(opened.changed).toBe(true);
      expect(await frozen(a.userId)).toBe(true);
    });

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

  it("refuses another person's passkey, a sign-in answer and an answer to another person's challenge", async () => {
    const a = await passwordless();
    const b = await passwordless();
    const { challenge } = await auth.startOwnerProof(a.userId);
    for (const passkey of [b.key.assert(challenge), await a.signedOut(), await b.signedIn()]) {
      await expect(auth.selfFreeze({ userId: a.userId, actor: me, reason: 'temporary', passkey })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    }
    // And the answer to a signed-in challenge signs nobody in.
    await expect(auth.confirmWebauthnAuthentication(a.handle, await a.signedIn())).rejects.toMatchObject({
      code: 'auth.invalid_credentials',
    });
    expect(await frozen(a.userId)).toBe(false);
  });
}
