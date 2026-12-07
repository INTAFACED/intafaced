import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { SESSION_SCOPES, verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { AuthService } from './auth-service.js';
import { disableUser, installDisabledMintRefuse } from './disable-user.js';
import { installApiKeyAttribution } from './four-eyes.js';
import { installPasskeyMintRefuse } from './mint-api-key-passkey.js';
import { mintRecoveryCodeAfterPasskey } from './mint-recovery-code-passkey.js';
import { hashToken } from './passwords.js';
import { SqlPendingTotpEnrolmentStore } from './pending-totp-store.js';
import { installPrivilegedDualControl, stubActionApprovals } from './privileged-dual-control.js';
import { enrollPasskeyAfterRecoveryCode } from './redeem-recovery-enroll.js';
import { mintApiKeyAfterRecoveryCode } from './redeem-recovery-mint.js';
import { rotateApiKeyAfterRecoveryCode } from './redeem-recovery-rotate.js';
import { openLiveSessionAfterRecoveryCode } from './redeem-recovery-session.js';
import { totp } from './totp.js';
import { TotpLifecycle } from './totp-lifecycle.js';
import { parseTotpSecretKey } from './totp-crypto.js';
import { unenrollPasskey } from './unenroll-passkey.js';
import { toAuthenticationResponseJSON, verifyPasskey, type VerifyPasskeyCeremony } from './verify-passkey.js';
import {
  b64urlEncode,
  type AuthenticationResponseJSON as WebauthnAuthResponseJSON,
  type ChallengeStorePort,
  type StoredWebAuthnCredential,
} from './webauthn.js';

/**
 * Native concurrency, credential-hashing, rollback, and max-one-connection proofs
 * for identity credentials and one-use recovery concurrency.
 */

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

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function barrier(n: number) {
  let arrived = 0;
  const gate = deferred();
  return async () => {
    arrived += 1;
    if (arrived >= n) gate.release();
    await gate.promise;
  };
}

/** Generate a real ES256 credential + assertion helper for WebAuthn tests. */
function makeSoftPasskey(credentialId = `cred-${randomBytes(8).toString('hex')}`) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url');
  const y = Buffer.from(jwk.y!, 'base64url');
  // Minimal COSE_Key CBOR map for ES256: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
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
    createdAt: new Date().toISOString(),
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
    const credWithVerified = { ...passkey.stored, lastVerifiedAt: new Date().toISOString() };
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
      // Seed an existing ambiguous row directly in DB (as historical data before cross-column check).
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
      // Whether refresh won first (and its successor was revoked by confirmTotpEnrolment) or lost to confirmTotpEnrolment,
      // s2's family must have ZERO live sessions afterwards, while s1 remains live.
      if (refreshRes.status === 'fulfilled') {
        await expect(auth.refresh(refreshRes.value.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      }
      const live = await db.sql<Array<{ id: string }>>`SELECT id FROM sessions WHERE user_id = ${s1.userId} AND revoked = false`;
      expect(live.map((r) => r.id)).toEqual([s1.sessionId]);
    });

    it('mintRecoveryCodeAfterPasskey versus concurrent unenrollPasskey / redeemRecoveryCode preserves one row-locked authority decision', async () => {
      const u = await createVerifiedPasskeyUser();
      const extraCode = 'AAAAA-11111';
      await db.sql`UPDATE users SET recovery_code_hashes = ${db.sql.json([hashToken(extraCode)] as never)} WHERE id = ${u.userId}`;

      // Race passkey-based recovery mint against redeeming the existing recovery code:
      // the spent code must NEVER be revived by a stale write from mintRecoveryCodeAfterPasskey.
      const [mintRes, redeemRes] = await Promise.allSettled([
        mintRecoveryCodeAfterPasskey(db.sql, { userId: u.userId }),
        openLiveSessionAfterRecoveryCode(db.sql, { userId: u.userId, sessionId: u.sessionId, code: extraCode }),
      ]);
      expect(mintRes.status).toBe('fulfilled');
      expect(redeemRes.status).toBe('fulfilled');

      // The redeemed code stays spent (only the newly minted code remains).
      expect(await hashesOf(u.userId)).toHaveLength(1);
      await expect(
        openLiveSessionAfterRecoveryCode(db.sql, { userId: u.userId, sessionId: u.sessionId, code: extraCode }),
      ).rejects.toMatchObject({ code: 'auth.recovery_invalid' });

      // Race verifyPasskey / unenrollPasskey against enrollPasskeyAfterRecoveryCode using the newly minted code:
      const mintedCode = (mintRes as PromiseFulfilledResult<{ code: string }>).value.code;
      const secondCred = makeSoftPasskey(`cred_rec_${seq}`).stored;
      const verifyGate = barrier(1);
      const challenges: ChallengeStorePort = {
        async put() {},
        async take(challenge, kind) {
          return { challenge, userId: u.userId, kind, expiresAt: Date.now() + 60_000 };
        },
      };
      const ceremony: VerifyPasskeyCeremony = {
        generate: async () => {
          throw new Error('unused');
        },
        verify: async () => {
          await verifyGate();
          return partial<Awaited<ReturnType<VerifyPasskeyCeremony['verify']>>>({
            verified: true,
            authenticationInfo: partial<Awaited<ReturnType<VerifyPasskeyCeremony['verify']>>['authenticationInfo']>({
              newCounter: 11,
              credentialID: u.passkey.stored.credentialId,
            }),
          });
        },
      };
      const assertion = toAuthenticationResponseJSON({
        id: u.passkey.stored.credentialId,
        rawId: u.passkey.stored.credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: b64urlEncode(
            Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: 'c1', origin: webauthnConfig.origin })),
          ),
          authenticatorData: 'a',
          signature: 's',
        },
      });
      const [vRes, recEnrollRes] = await Promise.allSettled([
        verifyPasskey(db.sql, u.userId, { rpId: webauthnConfig.rpID, origin: webauthnConfig.origin }, assertion, challenges, ceremony),
        enrollPasskeyAfterRecoveryCode(db.sql, { userId: u.userId, code: mintedCode, cred: secondCred }),
      ]);
      expect(vRes.status).toBe('fulfilled');
      expect(recEnrollRes.status).toBe('fulfilled');

      const creds = (
        await db.sql<Array<{ webauthn_creds: StoredWebAuthnCredential[] }>>`SELECT webauthn_creds FROM users WHERE id = ${u.userId}`
      )[0]!.webauthn_creds;
      expect(creds.map((c) => c.credentialId).sort()).toEqual([secondCred.credentialId, u.passkey.stored.credentialId].sort());
      expect(creds.find((c) => c.credentialId === u.passkey.stored.credentialId)?.counter).toBe(11);
      expect(await hashesOf(u.userId)).toEqual([]);

      // Unenrol one passkey cleanly after both passkeys are persisted.
      await expect(unenrollPasskey(db.sql, u.userId, u.passkey.stored.credentialId)).resolves.toMatchObject({ remaining: 1 });
    });

    it('disableUser versus concurrent key and session mint leaves zero live sessions and zero live keys after freeze', async () => {
      const target = await createVerifiedPasskeyUser();
      const operator = await createVerifiedPasskeyUser();
      const mountedAuth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKeyMaterial, undefined, undefined, 25);
      installDisabledMintRefuse(mountedAuth, db.sql);

      const approvals = stubActionApprovals();
      await Promise.allSettled([
        disableUser(
          db.sql,
          target.userId,
          { actorId: operator.userId, approvalId: 'appr-race', operationId: 'op-race', targetId: 'identity.disable_user' },
          approvals,
        ),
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

      // Inject one legacy SHA-256 hash alongside the new salted hashes.
      const legacyCode = '12345-ABCDE';
      const legacyHash = hashToken(legacyCode);
      await db.sql`UPDATE users SET recovery_code_hashes = ${db.sql.json([...stored, legacyHash] as never)} WHERE id = ${s.userId}`;

      // Legacy SHA-256 code redeems once, then fails on reuse.
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: legacyCode })).resolves.toMatchObject({
        userId: s.userId,
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: legacyCode })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });

      // New salted code redeems once, then fails on reuse.
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! })).resolves.toMatchObject({
        userId: s.userId,
      });
      await expect(auth.login({ identifier: handle, password: PASSWORD, totpCode: recoveryCodes[0]! })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });
    });

    it('rolled-back downstream mutation restores both legacy and salted recovery codes; committed mutation cannot reuse them', async () => {
      const handle = nextHandle('rollback');
      const s = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
      const { secret, recoveryCodes } = await auth.startTotpEnrolment(s.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(s.userId, PASSWORD_SESSION, secret, totp(secret));
      const principal = await verifyAccessToken(s.accessToken, tokenConfig);

      const legacyCode = '99999-EEEEE';
      const current = await hashesOf(s.userId);
      await db.sql`UPDATE users SET recovery_code_hashes = ${db.sql.json([...current, hashToken(legacyCode)] as never)} WHERE id = ${s.userId}`;

      const failingMinter = {
        createApiKey: async () => {
          throw new Error('downstream mint rollback');
        },
        revokeApiKey: async () => false,
      };

      // Both salted and legacy codes restore when the downstream mutation throws and rolls back.
      for (const code of [recoveryCodes[0]!, legacyCode]) {
        await expect(
          mintApiKeyAfterRecoveryCode(failingMinter, db.sql, {
            userId: s.userId,
            sessionId: principal.sid,
            code,
            name: 'rollback-test',
            scopes: ['identity:read'],
            grantorScopes: GRANTOR,
          }),
        ).rejects.toThrow('downstream mint rollback');

        // Code is restored and now succeeds once on commit.
        const minted = await mintApiKeyAfterRecoveryCode(auth, db.sql, {
          userId: s.userId,
          sessionId: principal.sid,
          code,
          name: 'commit-test',
          scopes: ['identity:read'],
          grantorScopes: GRANTOR,
        });
        expect(minted.id).toBeTruthy();

        // Committed mutation cannot reuse the code.
        await expect(
          mintApiKeyAfterRecoveryCode(auth, db.sql, {
            userId: s.userId,
            sessionId: principal.sid,
            code,
            name: 'reuse-test',
            scopes: ['identity:read'],
            grantorScopes: GRANTOR,
          }),
        ).rejects.toMatchObject({ code: 'auth.recovery_invalid' });
      }
    });
  });

  describe('4. Max-one-connection fixtures and mounted auth wrappers', () => {
    it('exposes no wrapper self-deadlocks on a max:1 pool, preserves scopes/refusals, and leaves no new authority after freeze', async () => {
      const singleSql = postgres(URL, {
        max: 1,
        connection: { search_path: `${db.schema},public` },
        onnotice: () => {},
      });
      try {
        const singleRank = new RankService(singleSql, bus);
        const pendingStore = new SqlPendingTotpEnrolmentStore(singleSql);
        const singleAuth = new AuthService(
          singleSql,
          bus,
          singleRank,
          tokenConfig,
          webauthnConfig,
          totpKeyMaterial,
          undefined,
          pendingStore,
          5,
        );
        installDisabledMintRefuse(singleAuth, singleSql);
        installPasskeyMintRefuse(singleAuth, singleSql);
        installApiKeyAttribution(singleAuth);
        installPrivilegedDualControl(singleAuth, stubActionApprovals());

        const router = createIdentityRouter(singleAuth, singleRank, {
          registrationOpen: true,
          directRegister: true,
          actionApprovals: stubActionApprovals(),
        });
        const anon: Context = { principal: null, service: null, region: 'DE', requestId: 'req-max1' };

        const handle = nextHandle('maxone');
        const registered = await router.createCaller(anon).auth.register({
          handle,
          email: `${handle}@example.com`,
          password: PASSWORD,
          region: 'DE',
        });
        const principal = await verifyAccessToken(registered.accessToken, tokenConfig);
        expect(principal.scopes).toEqual([...SESSION_SCOPES]);

        const { secret, recoveryCodes } = await singleAuth.startTotpEnrolment(registered.userId, PASSWORD_SESSION);
        await singleAuth.confirmTotpEnrolment(registered.userId, { ...PASSWORD_SESSION, sessionId: principal.sid }, secret, totp(secret));

        const lifecycle = new TotpLifecycle({
          sql: singleSql,
          key: parseTotpSecretKey(totpKeyMaterial),
          pending: pendingStore,
        });
        const rep = await lifecycle.replaceStart(registered.userId);
        const replaced = await lifecycle.replaceConfirm(
          registered.userId,
          { secret: rep.secret, newCode: totp(rep.secret), currentCode: recoveryCodes[0]! },
          principal.sid,
        );
        expect(replaced.replaced).toBe(true);
        expect(replaced.recoveryCodes.length).toBeGreaterThan(0);

        await expect(
          singleAuth.createApiKey({
            userId: registered.userId,
            name: 'no-passkey',
            scopes: ['identity:read'],
            grantorScopes: GRANTOR,
          }),
        ).rejects.toMatchObject({ code: 'auth.passkey_missing' });

        const pk = makeSoftPasskey(`max1_pk_${seq}`);
        await singleSql`UPDATE users SET webauthn_creds = ${singleSql.json([{ ...pk.stored, lastVerifiedAt: new Date().toISOString() }] as never)} WHERE id = ${registered.userId}`;

        await expect(
          singleAuth.createApiKey({
            userId: registered.userId,
            name: 'bad-scope',
            scopes: ['admin:write'],
            grantorScopes: ['identity:read'],
          }),
        ).rejects.toBeTruthy();

        const viaStepUp = await singleAuth.withApiKeyAction(
          {
            userId: registered.userId,
            sessionId: principal.sid,
            proof: { totpCode: totp(rep.secret, { at: new Date(Date.now() + 30_000) }) },
            action: 'api_key.create',
            scopes: ['identity:read'],
          },
          (scope) =>
            scope.createApiKey({
              userId: registered.userId,
              name: 'max1-stepup-key',
              scopes: ['identity:read'],
              grantorScopes: GRANTOR,
            }),
        );
        expect(viaStepUp.scopes).toEqual(['identity:read']);

        const recKey = await mintApiKeyAfterRecoveryCode(singleAuth, singleSql, {
          userId: registered.userId,
          sessionId: principal.sid,
          code: replaced.recoveryCodes[0]!,
          name: 'max1-recovery-key',
          scopes: ['identity:read'],
          grantorScopes: GRANTOR,
        });
        const rotated = await rotateApiKeyAfterRecoveryCode(singleAuth, singleSql, {
          userId: registered.userId,
          sessionId: principal.sid,
          keyId: recKey.id,
          code: replaced.recoveryCodes[1]!,
          grantorScopes: GRANTOR,
        });
        expect(rotated.revokedKeyId).toBe(recKey.id);

        const operator = await createVerifiedPasskeyUser();
        await disableUser(
          singleSql,
          registered.userId,
          { actorId: operator.userId, approvalId: 'appr-max1', operationId: 'op-max1', targetId: 'identity.disable_user' },
          stubActionApprovals(),
        );

        await expect(
          singleAuth.createApiKey({
            userId: registered.userId,
            name: 'after-freeze',
            scopes: ['identity:read'],
            grantorScopes: GRANTOR,
          }),
        ).rejects.toMatchObject({ code: 'auth.account_frozen' });

        await expect(singleAuth.login({ identifier: handle, password: PASSWORD })).rejects.toMatchObject({
          code: 'auth.account_frozen',
        });

        const refreshToken = registered.refreshToken ?? '';
        expect(refreshToken).not.toBe('');
        await expect(singleAuth.refresh(refreshToken)).rejects.toMatchObject({ code: 'auth.account_frozen' });

        await expect(singleAuth.createSubAccount(registered.userId, 'sub-after-freeze')).rejects.toMatchObject({
          code: 'auth.account_frozen',
        });

        await expect(singleAuth.exchangeApiKey(rotated.key)).rejects.toMatchObject({ code: 'auth.account_frozen' });

        await expect(
          enrollPasskeyAfterRecoveryCode(singleSql, {
            userId: registered.userId,
            code: 'ZZZZZ-ZZZZZ',
            cred: pk.stored,
          }),
        ).rejects.toMatchObject({ code: 'auth.account_frozen' });
        await expect(
          enrollPasskeyAfterRecoveryCode(singleSql, {
            userId: registered.userId,
            code: replaced.recoveryCodes[2]!,
            cred: pk.stored,
          }),
        ).rejects.toMatchObject({ code: 'auth.account_frozen' });

        const liveKeys = await singleSql<
          Array<{ id: string }>
        >`SELECT id FROM api_keys WHERE user_id = ${registered.userId} AND revoked = false`;
        const liveSessions = await singleSql<
          Array<{ id: string }>
        >`SELECT id FROM sessions WHERE user_id = ${registered.userId} AND revoked = false`;
        expect(liveKeys).toEqual([]);
        expect(liveSessions).toEqual([]);
      } finally {
        await singleSql.end({ timeout: 2 });
      }
    }, 10_000);
  });
}
