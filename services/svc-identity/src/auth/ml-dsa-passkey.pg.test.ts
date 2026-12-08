import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { softMlDsaPasskey } from './soft-passkey.testkit.js';
import { ML_DSA_65, b64urlDecode, b64urlEncode } from './webauthn.js';

/**
 * Against Postgres: an ML-DSA-65 passkey registers through the account's own door, signs in, and confirms a
 * withdrawal step-up; a tampered ML-DSA signature opens nothing. Every key and secret here is a TEST value.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', '..', 'drizzle', f), 'utf8'));

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('ML-DSA-65 passkey (Postgres unavailable)', () => {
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
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );

  const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
  let counter = 0;
  async function person() {
    const handle = `pq${process.pid}x${++counter}`;
    const email = `${handle}@example.com`;
    const session = await auth.register({ handle, email, password: PASSWORD });
    return { ...session, handle, email };
  }
  function tampered<T extends { response: { signature: string } }>(response: T): T {
    const sig = b64urlDecode(response.response.signature);
    sig[42] = sig[42]! ^ 0x01;
    return { ...response, response: { ...response.response, signature: b64urlEncode(sig) } };
  }

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('an ML-DSA-65 passkey (#12958)', () => {
    it('is offered first, registers with its algorithm stored, and signs in', async () => {
      const who = await person();
      const key = softMlDsaPasskey();
      const options = await auth.startWebauthnRegistration(who.userId, PASSWORD_SESSION);
      expect(options.pubKeyCredParams.map((p) => p.alg)).toEqual([ML_DSA_65, -7]);
      await expect(auth.confirmWebauthnRegistration(who.userId, PASSWORD_SESSION, key.register(options.challenge))).resolves.toEqual({
        credentialId: key.id,
      });
      const [row] = await db.sql<Array<{ webauthn_creds: Array<{ credentialId: string; alg?: number }> }>>`
        SELECT webauthn_creds FROM users WHERE id = ${who.userId}`;
      expect(row!.webauthn_creds).toEqual([expect.objectContaining({ credentialId: key.id, alg: ML_DSA_65 })]);

      const signIn = await auth.startWebauthnAuthentication(who.email);
      expect(signIn.allowCredentials.map((c) => c.id)).toEqual([key.id]);
      const session = await auth.confirmWebauthnAuthentication(who.email, key.assert(signIn.challenge));
      await expect(verifyAccessToken(session.accessToken, tokenConfig)).resolves.toMatchObject({ userId: who.userId, mfa: true });
    });

    it('refuses a tampered ML-DSA signature at sign-in and at a withdrawal step-up', async () => {
      const who = await person();
      const key = softMlDsaPasskey();
      const options = await auth.startWebauthnRegistration(who.userId, PASSWORD_SESSION);
      await auth.confirmWebauthnRegistration(who.userId, PASSWORD_SESSION, key.register(options.challenge));
      const sessionsBefore = await db.sql`SELECT id FROM sessions WHERE user_id = ${who.userId}`;

      const signIn = await auth.startWebauthnAuthentication(who.email);
      await expect(auth.confirmWebauthnAuthentication(who.email, tampered(key.assert(signIn.challenge)))).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
      expect(await db.sql`SELECT id FROM sessions WHERE user_id = ${who.userId}`).toHaveLength(sessionsBefore.length);

      const stepUp = await auth.startWebauthnStepUp(who.userId);
      await expect(
        auth.stepUp({ userId: who.userId, sessionId: who.sessionId, webauthn: tampered(key.assert(stepUp.challenge)) }),
      ).rejects.toMatchObject({ code: 'auth.webauthn_invalid' });
      const good = await auth.startWebauthnStepUp(who.userId);
      await expect(
        auth.stepUp({ userId: who.userId, sessionId: who.sessionId, webauthn: key.assert(good.challenge) }),
      ).resolves.toMatchObject({ accessToken: expect.any(String) });
    });
  });
}
