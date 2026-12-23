import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES } from '@intafaced/auth';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign, type KeyObject } from 'node:crypto';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService, AuthError } from './auth/auth-service.js';
import { TRADING_CHECKS_REVIEWER } from './kyc/trading-checks.js';
import { bindApiKeyProductScope, installApiKeyProductExchange, requestProductAls } from './auth/auth-service-product.js';
import { mintApiKeyWithProductScope } from './auth/mint-api-key-product.js';
import { installDisabledMintRefuse } from './auth/disable-user.js';
import { RankService } from './rank/rank-service.js';
import { totp } from './auth/totp.js';
import { encodeCbor } from './auth/cbor.js';
import {
  b64urlEncode,
  buildAuthenticatorData,
  buildClientDataJSON,
  coseKeyFromJwk,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from './auth/webauthn.js';

function totpNext(secret: string): string {
  const step = 30;
  const counter = Math.floor(Math.floor(Date.now() / 1000) / step);
  return totp(secret, { at: new Date((counter + 1) * step * 1000) });
}

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');

const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

if (migrations.length === 0) throw new Error(`No migrations found in ${drizzleDir}`);

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const webauthnConfig = {
  rpID: 'localhost',
  rpName: 'INTAFACED',
  origin: 'http://localhost:3000',
};

function softAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const cose = coseKeyFromJwk(jwk);
  const credId = randomBytes(16);
  let counter = 0;

  const sign = (authData: Buffer, clientDataJSON: Buffer, key: KeyObject = privateKey) => {
    const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
    return cryptoSign('SHA256', Buffer.concat([authData, clientDataHash]), { key, dsaEncoding: 'der' });
  };

  return {
    credId,
    registrationResponse(challenge: string): RegistrationResponseJSON {
      const clientDataJSON = buildClientDataJSON({
        type: 'webauthn.create',
        challenge,
        origin: webauthnConfig.origin,
      });
      const authData = buildAuthenticatorData({
        rpID: webauthnConfig.rpID,
        counter: 0,
        credential: { id: credId, publicKeyCose: cose },
      });
      const attestationObject = Buffer.from(
        encodeCbor(
          new Map<string | number, unknown>([
            ['fmt', 'none'],
            ['attStmt', new Map()],
            ['authData', new Uint8Array(authData)],
          ]) as never,
        ),
      );
      return {
        id: b64urlEncode(credId),
        rawId: b64urlEncode(credId),
        type: 'public-key',
        response: {
          clientDataJSON: b64urlEncode(clientDataJSON),
          attestationObject: b64urlEncode(attestationObject),
          transports: ['internal'],
        },
      };
    },
    assertionResponse(challenge: string): AuthenticationResponseJSON {
      counter += 1;
      const clientDataJSON = buildClientDataJSON({
        type: 'webauthn.get',
        challenge,
        origin: webauthnConfig.origin,
      });
      const authData = buildAuthenticatorData({ rpID: webauthnConfig.rpID, counter });
      const signature = sign(authData, clientDataJSON);
      return {
        id: b64urlEncode(credId),
        rawId: b64urlEncode(credId),
        type: 'public-key',
        response: {
          clientDataJSON: b64urlEncode(clientDataJSON),
          authenticatorData: b64urlEncode(authData),
          signature: b64urlEncode(signature),
        },
      };
    },
  };
}

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('svc-identity (Postgres unavailable — start docker compose)', () => {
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
  const totpSecretKeyMaterial = randomBytes(32).toString('base64');
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpSecretKeyMaterial, undefined, undefined, 25);
  installApiKeyProductExchange(auth, db.sql);
  installDisabledMintRefuse(auth, db.sql);
  await rank.seedTiers();

  let counter = 0;
  const unique = () => `u${process.pid}${++counter}`;

  const register = () => {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  const grantKyc = async (userId: string, tier: 'basic' | 'full') => {
    const operator = await register();
    const submitted = await auth.submitKyc({ userId, tier, jurisdiction: 'DE' });
    await auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, approvalParties: [] });
  };

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('login', () => {
    it('while the blocked-countries list is not set, refuses every sign-in with its typed reason and opens no session (J-identity-22 #1)', async () => {
      const handle = unique();
      await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple' });
      const before = (await db.sql<Array<{ count: number }>>`SELECT count(*)::int AS count FROM sessions`)[0]!.count;
      let unset = true;
      auth.setCountryListGate(() => unset);
      try {
        for (const password of ['correct horse battery staple', 'wrong password entirely'])
          await expect(auth.login({ identifier: handle, password })).rejects.toMatchObject({ code: 'identity.screening_unset' });
        await expect(auth.loginCodeRequest({ identifier: handle, mayJoin: () => true })).rejects.toMatchObject({
          code: 'identity.screening_unset',
        });
        const other = unique();
        await expect(
          auth.register({ handle: other, email: `${other}@example.com`, password: 'correct horse battery staple' }),
        ).rejects.toMatchObject({ code: 'identity.screening_unset' });
        expect(await db.sql`SELECT id FROM users WHERE handle = ${other}`).toHaveLength(0);
        const after = (await db.sql<Array<{ count: number }>>`SELECT count(*)::int AS count FROM sessions`)[0]!.count;
        expect(after).toBe(before);
        unset = false;
        await expect(auth.login({ identifier: handle, password: 'correct horse battery staple' })).resolves.toMatchObject({
          userId: expect.any(String),
        });
      } finally {
        auth.setCountryListGate(() => false);
      }
    });
  });

  describe('TOTP enrolment', () => {
    it('L231: enrolling TOTP revokes every other session of the account; the enrolling one survives', async () => {
      const first = await register();
      const rows = await db.sql<Array<{ handle: string }>>`SELECT handle FROM users WHERE id = ${first.userId}`;
      const second = await auth.login({ identifier: rows[0]!.handle, password: 'correct horse battery staple' });
      const { secret } = await auth.startTotpEnrolment(first.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(first.userId, { ...PASSWORD_SESSION, sessionId: first.sessionId }, secret, totp(secret));
      await expect(auth.refresh(second.refreshToken)).rejects.toBeInstanceOf(AuthError);
      await expect(auth.refresh(first.refreshToken)).resolves.toBeDefined();
    });

    it('refuses a TOTP code that was already consumed in this window (anti-replay)', async () => {
      const handle = unique();
      const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple' });
      const { secret } = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, secret, totp(secret));

      const code = totpNext(secret);
      await auth.login({ identifier: handle, password: 'correct horse battery staple', totpCode: code });

      await expect(auth.login({ identifier: handle, password: 'correct horse battery staple', totpCode: code })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });

      const live = await register();
      const { secret: s2 } = await auth.startTotpEnrolment(live.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(live.userId, PASSWORD_SESSION, s2, totp(s2));
      const stepCode = totpNext(s2);
      await auth.stepUp({ userId: live.userId, sessionId: live.sessionId, totpCode: stepCode });
      await expect(auth.stepUp({ userId: live.userId, sessionId: live.sessionId, totpCode: stepCode })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });
    });
  });

  describe('WebAuthn registration + assertion', () => {
    const enrolKey = async (userId: string) => {
      const authenticator = softAuthenticator();
      const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
      await auth.confirmWebauthnRegistration(userId, PASSWORD_SESSION, authenticator.registrationResponse(options.challenge));
      return authenticator;
    };

    it('answers an unknown handle, a handle without a passkey and a handle with one in the same shape (I-signin-sessions-02)', async () => {
      const withKey = await register();
      await enrolKey(withKey.userId);
      const keyHandle = (await db.sql<Array<{ handle: string }>>`SELECT handle FROM users WHERE id = ${withKey.userId}`)[0]!.handle;
      const bare = unique();
      await auth.register({ handle: bare, email: `${bare}@example.com`, password: 'correct horse battery staple' });
      const answers = [
        await auth.startWebauthnAuthentication(`nobody-${unique()}`),
        await auth.startWebauthnAuthentication(bare),
        await auth.startWebauthnAuthentication(keyHandle),
      ];
      for (const a of answers) {
        expect(Object.keys(a).sort()).toEqual(Object.keys(answers[0]!).sort());
        expect(a.timeout).toBe(answers[0]!.timeout);
        expect(a.allowCredentials!.length).toBeGreaterThanOrEqual(1);
        expect(a.allowCredentials!.length).toBeLessThanOrEqual(3);
        for (const c of a.allowCredentials!) expect(Object.keys(c).sort()).toEqual(['id', 'type']);
      }
      const again = await auth.startWebauthnAuthentication(bare);
      expect(again.allowCredentials).toEqual(answers[1]!.allowCredentials);
    });

    it('answers a frozen account as it did before the freeze, and names the freeze only to its own passkey (I-signin-sessions-02)', async () => {
      const session = await register();
      const authenticator = await enrolKey(session.userId);
      const handle = (await db.sql<Array<{ handle: string }>>`SELECT handle FROM users WHERE id = ${session.userId}`)[0]!.handle;
      const real = await auth.startWebauthnAuthentication(handle);
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${session.userId}`;
      const frozen = await auth.startWebauthnAuthentication(handle);
      expect(frozen.allowCredentials).toEqual(real.allowCredentials);
      await expect(
        auth.confirmWebauthnAuthentication(handle, softAuthenticator().assertionResponse(frozen.challenge)),
      ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
      const own = await auth.startWebauthnAuthentication(handle);
      await expect(auth.confirmWebauthnAuthentication(handle, authenticator.assertionResponse(own.challenge))).rejects.toMatchObject({
        code: 'auth.account_frozen',
      });
    });
  });

  describe('session refresh and rotation', () => {
    it('refuses refresh when the account is frozen (ID-P1-2)', async () => {
      const session = await register();
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${session.userId}`;
      await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({ code: 'auth.account_frozen' });
      await db.sql`UPDATE users SET status = 'active' WHERE id = ${session.userId}`;
      await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({
        code: expect.stringMatching(/^auth\.(session_reused|session_invalid)$/),
      });
    });
  });

  describe('API keys', () => {
    it('refuses scopes the granting session does not hold — no row written', async () => {
      const session = await register();
      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'widen',
          scopes: ['pay:read'],
          grantorScopes: ['identity:write', 'trade:read'],
        }),
      ).rejects.toThrow(/does not hold/);

      const stored = await db.sql<Array<{ id: string }>>`
        SELECT id FROM api_keys WHERE user_id = ${session.userId}
      `;
      expect(stored).toHaveLength(0);
    });

    it('refuses a delegate minting a further key — no row written', async () => {
      const session = await register();
      const parent = await auth.createApiKey({
        userId: session.userId,
        name: 'parent',
        scopes: ['identity:write', 'trade:read'],
        grantorScopes: SESSION_SCOPES,
      });

      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'nested',
          scopes: ['trade:read'],
          grantorScopes: ['identity:write', 'trade:read'],
          grantorKid: parent.id,
        }),
      ).rejects.toMatchObject({ code: 'auth.delegate_cannot_grant' });

      const stored = await db.sql<Array<{ name: string }>>`
        SELECT name FROM api_keys WHERE user_id = ${session.userId}
      `;
      expect(stored.map((r) => r.name)).toEqual(['parent']);
    });

    it('refuses to mint a key that could withdraw — service AND database', async () => {
      const session = await register();

      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'dangerous',
          scopes: ['trade:read', 'trade:withdraw'],
          grantorScopes: SESSION_SCOPES,
        }),
      ).rejects.toThrow(/interactive/);

      await expect(
        db.sql`
          INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes)
          VALUES (${session.userId}, 'x', 'h-withdraw-ck', 'ifc_x', ARRAY['trade:withdraw'])
        `,
      ).rejects.toThrow(/api_keys_no_withdraw_ck/);

      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'payout-bot',
          scopes: ['pay:payout'],
          grantorScopes: SESSION_SCOPES,
        }),
      ).rejects.toThrow(/step-up/);

      await db.sql`
        INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes)
        VALUES (${session.userId}, 'pay_x', 'hp-payout-ck', 'ifc_p', ARRAY['pay:payout'])
      `;

      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'desk-bot',
          scopes: ['admin:write'],
          grantorScopes: ['admin:write', 'admin:read', 'support:ops', 'admin:compliance', 'market:ops'],
        }),
      ).rejects.toThrow(/cannot be granted to an API key/);

      await expect(
        auth.createApiKey({ userId: session.userId, name: 'agent-bot', scopes: ['agents:execute'], grantorScopes: ['agents:execute'] }),
      ).rejects.toThrow(/cannot be granted to an API key/);

      for (const scope of [
        'admin:write',
        'admin:read',
        'admin:compliance',
        'support:ops',
        'support:lookup',
        'market:ops',
        'campaigns:ops',
        'agents:execute',
      ]) {
        await expect(
          db.sql`
            INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes)
            VALUES (${session.userId}, ${'desk_' + scope}, ${'hd-' + scope}, 'ifc_d', ${[scope]})
          `,
        ).rejects.toThrow(/api_keys_no_withdraw_ck/);
      }
    });

    it('stops accepting a revoked or expired key', async () => {
      const session = await register();
      const { key, id } = await auth.createApiKey({
        userId: session.userId,
        name: 'bot',
        scopes: ['trade:read'],
        grantorScopes: SESSION_SCOPES,
      });
      expect(await auth.verifyApiKey(key)).not.toBeNull();

      await auth.revokeApiKey(session.userId, id);
      expect(await auth.verifyApiKey(key)).toBeNull();

      const other = await auth.createApiKey({
        userId: session.userId,
        name: 'expiring',
        scopes: ['trade:read'],
        grantorScopes: SESSION_SCOPES,
        expiresAt: new Date('2020-01-01T00:00:00Z'),
      });
      expect(await auth.verifyApiKey(other.key)).toBeNull();
    });

    it('will not let one user revoke another user’s key', async () => {
      const owner = await register();
      const attacker = await register();
      const { id } = await auth.createApiKey({ userId: owner.userId, name: 'mine', scopes: ['trade:read'], grantorScopes: SESSION_SCOPES });

      expect(await auth.revokeApiKey(attacker.userId, id)).toBe(false);
    });

    it('honours domain_whitelist on exchange (empty = open; foreign origin refused)', async () => {
      const session = await register();

      const open = await auth.createApiKey({
        userId: session.userId,
        name: 'open-bot',
        scopes: ['trade:read'],
        grantorScopes: SESSION_SCOPES,
      });
      await expect(auth.exchangeApiKey(open.key)).resolves.toMatchObject({ userId: session.userId });
      await expect(auth.exchangeApiKey(open.key, 'https://evil.example')).resolves.toMatchObject({
        userId: session.userId,
      });

      const locked = await auth.createApiKey({
        userId: session.userId,
        name: 'browser-key',
        scopes: ['trade:read'],
        grantorScopes: SESSION_SCOPES,
        domainWhitelist: ['app.example.com', 'https://partner.example'],
      });
      await expect(auth.exchangeApiKey(locked.key, 'https://app.example.com')).resolves.toMatchObject({
        userId: session.userId,
      });
      await expect(auth.exchangeApiKey(locked.key, 'https://partner.example/path')).resolves.toMatchObject({
        userId: session.userId,
      });
      await expect(auth.exchangeApiKey(locked.key, 'https://evil.example')).rejects.toMatchObject({
        code: 'auth.domain_not_allowed',
      });
      await expect(auth.exchangeApiKey(locked.key)).rejects.toMatchObject({
        code: 'auth.domain_not_allowed',
      });
      await expect(auth.exchangeApiKey(locked.key, null)).rejects.toMatchObject({
        code: 'auth.domain_not_allowed',
      });
    });

    it('mint/bind product scope: listed product proceeds; foreign/missing refuse; empty stays unset', async () => {
      const session = await register();

      const open = await mintApiKeyWithProductScope(auth, db.sql, {
        userId: session.userId,
        name: 'open-product',
        scopes: ['trade:read', 'p2p:read'],
        grantorScopes: SESSION_SCOPES,
        products: [],
      });
      expect(open.productScopes).toEqual([]);
      expect(open.productScopes).not.toContain('trade');
      await expect(auth.exchangeApiKey(open.key)).resolves.toMatchObject({ userId: session.userId });
      await expect(requestProductAls.run('pay', () => auth.exchangeApiKey(open.key))).resolves.toMatchObject({
        userId: session.userId,
      });

      await expect(
        mintApiKeyWithProductScope(auth, db.sql, {
          userId: session.userId,
          name: 'widen',
          scopes: ['trade:read'],
          grantorScopes: SESSION_SCOPES,
          products: ['pay'],
        }),
      ).rejects.toMatchObject({ code: 'auth.product_widen' });

      await expect(
        mintApiKeyWithProductScope(auth, db.sql, {
          userId: session.userId,
          name: 'outside',
          scopes: ['p2p:read'],
          grantorScopes: SESSION_SCOPES,
          products: ['trade'],
        }),
      ).rejects.toMatchObject({ code: 'auth.product_outside' });

      const minted = await auth.createApiKey({
        userId: session.userId,
        name: 'bind-product',
        scopes: ['trade:read'],
        grantorScopes: SESSION_SCOPES,
      });
      const bound = await bindApiKeyProductScope(db.sql, session.userId, minted.id, ['  TRADE  '], SESSION_SCOPES);
      expect(bound.productScopes).toEqual(['trade']);
      await expect(requestProductAls.run('trade', () => auth.exchangeApiKey(minted.key))).resolves.toMatchObject({
        userId: session.userId,
      });
      await expect(requestProductAls.run('p2p', () => auth.exchangeApiKey(minted.key))).rejects.toMatchObject({
        code: 'auth.domain_not_allowed',
      });
      await expect(auth.exchangeApiKey(minted.key)).rejects.toMatchObject({
        code: 'auth.domain_not_allowed',
      });
    });

    it('a sandbox key is limited to pay scopes: only svc-pay honours sandbox mode', async () => {
      const session = await register();
      for (const scopes of [['trade:read'], ['pay:read', 'trade:write'], ['p2p:read']]) {
        const grantorScopes = [...SESSION_SCOPES, 'pay:read', 'pay:write'];
        await expect(
          auth.createApiKey({ userId: session.userId, name: 'sandbox-wide', scopes, grantorScopes, mode: 'sandbox' }),
        ).rejects.toMatchObject({ code: 'auth.sandbox_scope_not_pay' });
      }
      const rows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM api_keys WHERE user_id = ${session.userId}`;
      expect(rows[0]!.n).toBe(0);
      await expect(
        auth.createApiKey({
          userId: session.userId,
          name: 'sandbox-pay',
          scopes: ['pay:read', 'pay:write'],
          grantorScopes: [...SESSION_SCOPES, 'pay:read', 'pay:write'],
          mode: 'sandbox',
        }),
      ).resolves.toMatchObject({ mode: 'sandbox' });
      await expect(
        auth.createApiKey({ userId: session.userId, name: 'live-wide', scopes: ['trade:read'], grantorScopes: SESSION_SCOPES }),
      ).resolves.toMatchObject({ mode: 'live' });
    });
  });

  describe('sub-accounts', () => {
    it('freezeIdentity soft-revokes every sub-account and does not un-revoke on thaw', async () => {
      const session = await register();
      const a = await auth.createSubAccount(session.userId, 'a');
      const b = await auth.createSubAccount(session.userId, 'b');

      const frozen = await auth.freezeIdentity(session.userId);
      expect(frozen.subAccountsRevoked).toBe(2);
      const listed = await auth.listSubAccounts(session.userId, 200);
      expect(listed.every((s) => s.revoked)).toBe(true);

      await auth.unfreezeIdentity(session.userId);
      const afterThaw = await auth.listSubAccounts(session.userId, 200);
      expect(afterThaw.find((s) => s.id === a.id)?.revoked).toBe(true);
      expect(afterThaw.find((s) => s.id === b.id)?.revoked).toBe(true);
    });

    it('will not let one user revoke another user’s sub-account', async () => {
      const owner = await register();
      const attacker = await register();
      const { id } = await auth.createSubAccount(owner.userId, 'mine');

      expect(await auth.revokeSubAccount(attacker.userId, id)).toBe(false);
      const still = await auth.listSubAccounts(owner.userId, 200);
      expect(still[0]).toMatchObject({ id, revoked: false });
    });

    describe('assertSubAccountTransferDoor — ownership at the door', () => {
      it('refuses a foreign or missing partition without confirming which', async () => {
        const owner = await register();
        const other = await register();
        const mine = await auth.createSubAccount(owner.userId, 'mine');
        const theirs = await auth.createSubAccount(other.userId, 'theirs');

        await expect(auth.assertSubAccountTransferDoor(owner.userId, mine.id, theirs.id)).rejects.toMatchObject({
          code: 'auth.sub_account_denied',
        });
        await expect(
          auth.assertSubAccountTransferDoor(owner.userId, mine.id, '00000000-0000-4000-8000-000000000099'),
        ).rejects.toMatchObject({ code: 'auth.sub_account_denied' });
      });

      it('refuses when either side is revoked', async () => {
        const owner = await register();
        const a = await auth.createSubAccount(owner.userId, 'live');
        const b = await auth.createSubAccount(owner.userId, 'dead');
        await auth.revokeSubAccount(owner.userId, b.id);

        await expect(auth.assertSubAccountTransferDoor(owner.userId, a.id, b.id)).rejects.toMatchObject({
          code: 'auth.sub_account_revoked',
        });
      });
    });
  });

  describe('KYC', () => {
    it('ignores an expired record', async () => {
      const session = await register();
      await grantKyc(session.userId, 'full');
      await db.sql`UPDATE kyc_records SET expires_at = now() - interval '1 day' WHERE user_id = ${session.userId}`;
      expect(await auth.kycTier(session.userId)).toBe('none');
    });
  });

  describe('KYC review flow', () => {
    it('refuses a review by anyone whose KYC it is: the reviewer, the named second operator or either approval party', async () => {
      const session = await register();
      const operator = await register();
      const submitted = await auth.submitKyc({ userId: session.userId, tier: 'basic', jurisdiction: 'DE' });
      const self = { code: 'auth.kyc_self_review' };

      await expect(
        auth.approveKycRecord({ recordId: submitted.id, reviewerId: session.userId, approvalParties: [] }),
      ).rejects.toMatchObject(self);
      await expect(
        auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, confirmActorId: session.userId, approvalParties: [] }),
      ).rejects.toMatchObject(self);
      for (const approvalParties of [
        [session.userId, operator.userId],
        [operator.userId, session.userId],
      ]) {
        await expect(auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, approvalParties })).rejects.toMatchObject(
          self,
        );
        await expect(
          auth.rejectKycRecord({ reasonCode: 'document_unreadable', recordId: submitted.id, reviewerId: operator.userId, approvalParties }),
        ).rejects.toMatchObject(self);
      }

      expect(await auth.kycTier(session.userId)).toBe('none');
      expect(await auth.getKycRecord(submitted.id)).toMatchObject({ status: 'pending', reviewedBy: null });

      const third = await register();
      await expect(
        auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, approvalParties: [operator.userId, third.userId] }),
      ).resolves.toMatchObject({ status: 'approved', reviewedBy: operator.userId });
    });

    it('refuses to approve a rejected record', async () => {
      const session = await register();
      const operator = await register();
      const submitted = await auth.submitKyc({ userId: session.userId, tier: 'basic', jurisdiction: 'DE' });
      await auth.rejectKycRecord({
        reasonCode: 'document_unreadable',
        recordId: submitted.id,
        reviewerId: operator.userId,
        approvalParties: [],
      });

      await expect(
        auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, approvalParties: [] }),
      ).rejects.toMatchObject({
        code: 'auth.kyc_not_pending',
      });
      expect(await auth.kycTier(session.userId)).toBe('none');
    });

    it('refuses to reject an already-approved record', async () => {
      const session = await register();
      const operator = await register();
      const submitted = await auth.submitKyc({ userId: session.userId, tier: 'basic', jurisdiction: 'DE' });
      await auth.approveKycRecord({ recordId: submitted.id, reviewerId: operator.userId, approvalParties: [] });

      await expect(
        auth.rejectKycRecord({
          reasonCode: 'document_unreadable',
          recordId: submitted.id,
          reviewerId: operator.userId,
          approvalParties: [],
        }),
      ).rejects.toMatchObject({
        code: 'auth.kyc_not_pending',
      });
      expect(await auth.kycTier(session.userId)).toBe('basic');
    });

    describe('account state for another service to read', () => {
      // Catches: account state dropping the trading-checks clearance, so every engine order for that person is refused at tier none; the field is optional on the wire.
      it('reports a person cleared by the trading checks alone, so an engine trading for them trades at basic (#15697)', async () => {
        const session = await register();
        await db.sql`
          INSERT INTO kyc_records (user_id, tier, jurisdiction, status, reviewed_by, reviewed_at)
          VALUES (${session.userId}, 'basic', 'DE', 'approved', ${TRADING_CHECKS_REVIEWER}, now())`;
        expect(await auth.accountState(session.userId)).toMatchObject({ kycTier: 'none', tradingCleared: true });
      });
    });
  });

  describe('step-up elevation', () => {
    const enrol = async (userId: string) => {
      const { secret, recoveryCodes } = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(userId, PASSWORD_SESSION, secret, totp(secret));
      return { secret, recoveryCodes };
    };

    it('the elevated token expires far sooner than a normal one', async () => {
      const session = await register();
      const { secret } = await enrol(session.userId);

      const elevated = await auth.stepUp({
        userId: session.userId,
        sessionId: session.sessionId,
        totpCode: totpNext(secret),
      });
      const [dbNow] = await db.sql<Array<{ now: Date }>>`SELECT now() AS now`;
      const lifetimeSeconds = (elevated.expiresAt.getTime() - dbNow!.now.getTime()) / 1000;

      expect(lifetimeSeconds).toBeLessThanOrEqual(300);
      expect(lifetimeSeconds).toBeGreaterThan(240);
    });

    it('refuses to elevate off a session that has been logged out', async () => {
      const session = await register();
      const { secret } = await enrol(session.userId);
      await auth.logoutAll(session.userId);

      await expect(auth.stepUp({ userId: session.userId, sessionId: session.sessionId, totpCode: totpNext(secret) })).rejects.toMatchObject(
        {
          code: 'auth.session_invalid',
        },
      );
    });

    it('refuses recovery step-up on a frozen account before burning the code', async () => {
      const session = await register();
      const { recoveryCodes } = await enrol(session.userId);
      const code = recoveryCodes[0]!;
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${session.userId}`;

      await expect(auth.stepUp({ userId: session.userId, sessionId: session.sessionId, totpCode: code })).rejects.toMatchObject({
        code: 'auth.account_frozen',
      });

      await db.sql`UPDATE users SET status = 'active' WHERE id = ${session.userId}`;
      const remaining = await db.sql<Array<{ recovery_code_hashes: unknown }>>`
        SELECT recovery_code_hashes FROM users WHERE id = ${session.userId}
      `;
      expect(normalizeStringList(remaining[0]!.recovery_code_hashes)).toHaveLength(recoveryCodes.length);
    });

    it('refuses recovery step-up on a dead session without burning the code', async () => {
      const session = await register();
      const { recoveryCodes } = await enrol(session.userId);
      const code = recoveryCodes[0]!;
      await auth.logoutAll(session.userId);

      await expect(auth.stepUp({ userId: session.userId, sessionId: session.sessionId, totpCode: code })).rejects.toMatchObject({
        code: 'auth.session_invalid',
      });

      const remaining = await db.sql<Array<{ recovery_code_hashes: unknown }>>`
        SELECT recovery_code_hashes FROM users WHERE id = ${session.userId}
      `;
      expect(normalizeStringList(remaining[0]!.recovery_code_hashes)).toHaveLength(recoveryCodes.length);
    });

    const enrolPasskey = async (userId: string) => {
      const authenticator = softAuthenticator();
      const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
      await auth.confirmWebauthnRegistration(userId, PASSWORD_SESSION, authenticator.registrationResponse(options.challenge));
      return authenticator;
    };

    it('refuses a login assertion for withdraw step-up (kind isolation)', async () => {
      const session = await register();
      const handle = (await db.sql<Array<{ handle: string }>>`SELECT handle FROM users WHERE id = ${session.userId}`)[0]!.handle;
      const authenticator = await enrolPasskey(session.userId);

      const loginOptions = await auth.startWebauthnAuthentication(handle);
      await expect(
        auth.stepUp({
          userId: session.userId,
          sessionId: session.sessionId,
          webauthn: authenticator.assertionResponse(loginOptions.challenge),
        }),
      ).rejects.toMatchObject({ code: 'auth.webauthn_invalid' });

      const stepOptions = await auth.startWebauthnStepUp(session.userId);
      await expect(
        auth.confirmWebauthnAuthentication(handle, authenticator.assertionResponse(stepOptions.challenge)),
      ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    });

    it('refuses passkey step-up on a frozen account and a dead session', async () => {
      const session = await register();
      const authenticator = await enrolPasskey(session.userId);

      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${session.userId}`;
      await expect(auth.startWebauthnStepUp(session.userId)).rejects.toMatchObject({
        code: 'auth.account_frozen',
      });
      await db.sql`UPDATE users SET status = 'active' WHERE id = ${session.userId}`;

      const options = await auth.startWebauthnStepUp(session.userId);
      await auth.logoutAll(session.userId);
      await expect(
        auth.stepUp({
          userId: session.userId,
          sessionId: session.sessionId,
          webauthn: authenticator.assertionResponse(options.challenge),
        }),
      ).rejects.toMatchObject({ code: 'auth.session_invalid' });
    });
  });
}

function normalizeStringList(raw: unknown): string[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === 'string');
}
