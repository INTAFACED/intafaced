import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { FounderControls, parseFounderPair } from '../controls/founder-controls.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { installDisabledMintRefuse } from './disable-user.js';
import { hashToken } from './passwords.js';
import { totp } from './totp.js';
import { b64urlEncode, type AuthenticationResponseJSON as WebauthnAuthResponseJSON, type StoredWebAuthnCredential } from './webauthn.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const GRANTOR = [...SESSION_SCOPES];

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-concurrency-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const totpKeyMaterial = randomBytes(32).toString('base64');

function makeSoftPasskey(credentialId = `cred-${randomBytes(8).toString('hex')}`) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url');
  const y = Buffer.from(jwk.y!, 'base64url');
  const coseKey = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
  const stored: StoredWebAuthnCredential = {
    credentialId,
    publicKey: b64urlEncode(coseKey),
    counter: 0,
    transports: ['internal'],
    createdAt: '2026-06-01T00:00:00.000Z',
  };
  let counter = 0;
  const assert = (challenge: string): WebauthnAuthResponseJSON => {
    counter += 1;
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: webauthnConfig.origin }), 'utf8');
    const authData = Buffer.concat([
      Buffer.from(hashToken(webauthnConfig.rpID), 'hex'),
      Buffer.from([0x05]),
      Buffer.from([(counter >>> 24) & 0xff, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff]),
    ]);
    const clientHash = Buffer.from(hashToken(clientDataJSON.toString('utf8')), 'hex');
    const sig = sign('sha256', Buffer.concat([authData, clientHash]), { key: privateKey, dsaEncoding: 'der' });
    return {
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: b64urlEncode(clientDataJSON),
        authenticatorData: b64urlEncode(authData),
        signature: b64urlEncode(sig),
      },
      clientExtensionResults: {},
    };
  };
  return { stored, assert };
}

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('identity credentials & one-use recovery concurrency (Postgres unavailable)', () => {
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
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKeyMaterial, undefined, undefined, 25);
  await rank.seedTiers();

  let seq = 0;
  const nextHandle = (prefix = 'id4542') => `${prefix}_${process.pid}_${++seq}`;

  const createVerifiedPasskeyUser = async () => {
    const handle = nextHandle('pk');
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
    const passkey = makeSoftPasskey(`cred_${seq}`);
    const credWithVerified = { ...passkey.stored, lastVerifiedAt: '2099-01-01T00:00:00.000Z' };
    await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([credWithVerified] as never)} WHERE id = ${session.userId}`;
    return { ...session, handle, passkey, credWithVerified };
  };

  const hashesOf = async (userId: string) =>
    (await db.sql<Array<{ h: string[] }>>`SELECT recovery_code_hashes AS h FROM users WHERE id = ${userId}`)[0]!.h;

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('1. Cross-column registration and ambiguous login identifiers', () => {
    it('native simultaneous registration across handle/email columns cannot assign one login identifier to two accounts', async () => {
      const idA = nextHandle('crossA');
      const idB = nextHandle('crossB');
      const outcomes = await Promise.allSettled([
        auth.register({ handle: idA, email: idB, password: PASSWORD }),
        auth.register({ handle: idB, email: idA, password: PASSWORD }),
      ]);
      const wins = outcomes.filter((r) => r.status === 'fulfilled');
      const losses = outcomes.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(wins).toHaveLength(1);
      expect(losses).toHaveLength(1);
      expect(['auth.handle_taken', 'auth.email_taken']).toContain((losses[0]!.reason as { code?: string }).code);

      const rows = await db.sql<Array<{ id: string }>>`
        SELECT id FROM users WHERE handle IN (${idA}, ${idB}) OR email IN (${idA}, ${idB})
      `;
      expect(rows).toHaveLength(1);
    });

    it('an existing ambiguous identifier cannot log in or select an arbitrary WebAuthn owner', async () => {
      const shared = nextHandle('ambig');
      const otherHandle = nextHandle('ambig2');
      const u1 = await auth.register({ handle: shared, email: `${shared}@example.com`, password: PASSWORD });
      const u2 = await auth.register({ handle: otherHandle, email: `${otherHandle}@example.com`, password: PASSWORD });
      await db.sql`UPDATE users SET email = ${shared} WHERE id = ${u2.userId}`;

      const pk1 = makeSoftPasskey(`ambig_pk_1_${seq}`);
      const pk2 = makeSoftPasskey(`ambig_pk_2_${seq}`);
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([pk1.stored] as never)} WHERE id = ${u1.userId}`;
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([pk2.stored] as never)} WHERE id = ${u2.userId}`;

      await expect(auth.login({ identifier: shared, password: PASSWORD })).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });

      const opts = await auth.startWebauthnAuthentication(shared);
      const offered = (opts.allowCredentials ?? []).map((c) => c.id);
      expect(offered).not.toContain(pk1.stored.credentialId);
      expect(offered).not.toContain(pk2.stored.credentialId);

      await expect(auth.confirmWebauthnAuthentication(shared, pk1.assert(opts.challenge))).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
      await expect(auth.confirmWebauthnAuthentication(shared, pk2.assert(opts.challenge))).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
    });
  });

  describe('2. Row-locked authority races', () => {
    it('TOTP enrolment versus concurrent refresh preserves one authority decision without losing the pending enrolment', async () => {
      const handle = nextHandle('totprace');
      const s1 = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
      const s2 = await auth.login({ identifier: handle, password: PASSWORD });
      const { secret } = await auth.startTotpEnrolment(s1.userId, PASSWORD_SESSION);

      const [enrolRes, refreshRes] = await Promise.allSettled([
        auth.confirmTotpEnrolment(s1.userId, { ...PASSWORD_SESSION, sessionId: s1.sessionId }, secret, totp(secret)),
        auth.refresh(s2.refreshToken),
      ]);

      expect(enrolRes.status).toBe('fulfilled');
      if (refreshRes.status === 'fulfilled') {
        await expect(auth.refresh(refreshRes.value.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      }
      const live = await db.sql<Array<{ id: string }>>`SELECT id FROM sessions WHERE user_id = ${s1.userId} AND revoked = false`;
      expect(live.map((r) => r.id)).toEqual([s1.sessionId]);
    });

    it('a staff freeze versus concurrent key and session mint leaves zero live sessions and zero live keys after freeze', async () => {
      const target = await createVerifiedPasskeyUser();
      const operator = await createVerifiedPasskeyUser();
      const second = await createVerifiedPasskeyUser();
      const controls = new FounderControls(db.sql, parseFounderPair(operator.userId, second.userId));
      expect(await controls.bootstrap()).toBe(true);
      await db.sql`UPDATE sessions SET mfa = true WHERE id = ${operator.sessionId}`;
      const { token } = await issueAccessToken(
        { userId: operator.userId, sessionId: operator.sessionId, scopes: ['ops:read', 'ops:write'], mfa: true },
        tokenConfig,
      );
      const staff = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: randomUUID() };
      const mountedAuth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKeyMaterial, undefined, undefined, 25);
      installDisabledMintRefuse(mountedAuth, db.sql);

      const [freeze] = await Promise.allSettled([
        controls.change(staff, {
          requestId: randomUUID(),
          target: { area: 'identity', userId: target.userId },
          action: 'restrict',
          reason: 'Incident review',
          expectedVersion: '0',
        }),
        mountedAuth.createApiKey({
          userId: target.userId,
          name: 'race-key-1',
          scopes: ['identity:read'],
          grantorScopes: GRANTOR,
        }),
        mountedAuth.createApiKey({
          userId: target.userId,
          name: 'race-key-2',
          scopes: ['identity:read'],
          grantorScopes: GRANTOR,
        }),
        mountedAuth.login({ identifier: target.handle, password: PASSWORD }),
      ]);
      expect(freeze).toMatchObject({ status: 'fulfilled', value: { outcome: 'changed' } });

      const [userRow] = await db.sql<Array<{ status: string }>>`SELECT status FROM users WHERE id = ${target.userId}`;
      expect(userRow!.status).toBe('frozen');
      const liveKeys = await db.sql<Array<{ id: string }>>`SELECT id FROM api_keys WHERE user_id = ${target.userId} AND revoked = false`;
      const liveSessions = await db.sql<
        Array<{ id: string }>
      >`SELECT id FROM sessions WHERE user_id = ${target.userId} AND revoked = false`;
      expect(liveKeys).toEqual([]);
      expect(liveSessions).toEqual([]);
    });
  });

  describe('3. Legacy SHA-256 + new salted recovery codes and rollback atomicity', () => {
    it('stores newly issued recovery codes as salted password hashes while still redeeming legacy SHA-256 codes once', async () => {
      const handle = nextHandle('salted');
      const s = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
      const { secret, recoveryCodes } = await auth.startTotpEnrolment(s.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(s.userId, PASSWORD_SESSION, secret, totp(secret));

      const stored = await hashesOf(s.userId);
      expect(stored).toHaveLength(recoveryCodes.length);
      for (const h of stored) {
        expect(h.startsWith('$argon2') || h.startsWith('$scrypt$')).toBe(true);
        expect(h).not.toMatch(/^[a-f0-9]{64}$/);
      }

      const legacyCode = '12345-ABCDE';
      const legacyHash = hashToken(legacyCode);
      await db.sql`UPDATE users SET recovery_code_hashes = ${db.sql.json([...stored, legacyHash] as never)} WHERE id = ${s.userId}`;

      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: legacyCode })).resolves.toMatchObject({
        userId: s.userId,
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: legacyCode })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });

      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! })).resolves.toMatchObject({
        userId: s.userId,
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });
    });
  });
}
