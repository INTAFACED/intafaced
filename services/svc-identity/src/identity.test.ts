import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { verifyAccessToken, SESSION_SCOPES } from '@intafaced/auth';
import { checkAccess, screeningFailClosedFromEnv, UNSET_SCREENING_LIST } from '@intafaced/config';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign, type KeyObject } from 'node:crypto';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { installApiKeyProductExchange } from './auth/auth-service-product.js';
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
const MFA_SESSION = { mfa: true, privileged: false, stepUpVerified: true } as const;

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


    it('rejects a wrong confirmation code', async () => {
      const session = await register();
      const { secret } = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
      await expect(auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, secret, '000000')).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });
    });

    it('completes enrolment when start and confirm hit different AuthService instances (multi-pod)', async () => {
      const authB = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpSecretKeyMaterial);
      const session = await register();
      const { secret } = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);

      await authB.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, secret, totp(secret));

      const after = await db.sql<Array<{ totp_secret: string | null }>>`
        SELECT totp_secret FROM users WHERE id = ${session.userId}
      `;
      expect(after[0]!.totp_secret).toMatch(/^enc:v1:/);

      await expect(authB.confirmTotpEnrolment(session.userId, MFA_SESSION, secret, totpNext(secret))).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });
    });

    it('wrong secret on confirm does not burn a legitimate pending enrolment', async () => {
      const session = await register();
      const { secret } = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
      const wrongSecret = secret === 'A'.repeat(32) ? 'B'.repeat(32) : 'A'.repeat(32);

      await expect(auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, wrongSecret, totp(wrongSecret))).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });

      await auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, secret, totp(secret));
      const after = await db.sql<Array<{ totp_secret: string | null }>>`
        SELECT totp_secret FROM users WHERE id = ${session.userId}
      `;
      expect(after[0]!.totp_secret).toMatch(/^enc:v1:/);
    });



    it('stores hashed recovery codes on confirm and redeems once at login (ID-P1-1)', async () => {
      const handle = unique();
      const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple' });
      const { secret, recoveryCodes } = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
      expect(recoveryCodes.length).toBeGreaterThan(0);

      const before = await db.sql<Array<{ recovery_code_hashes: unknown }>>`
        SELECT recovery_code_hashes FROM users WHERE id = ${session.userId}
      `;
      expect(normalizeStringList(before[0]!.recovery_code_hashes)).toEqual([]);

      await auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, secret, totp(secret));

      const after = await db.sql<Array<{ recovery_code_hashes: unknown }>>`
        SELECT recovery_code_hashes FROM users WHERE id = ${session.userId}
      `;
      const hashes = normalizeStringList(after[0]!.recovery_code_hashes);
      expect(hashes).toHaveLength(recoveryCodes.length);
      for (const h of hashes) {
        expect(h.startsWith('$argon2') || h.startsWith('$scrypt$')).toBe(true);
        expect(recoveryCodes).not.toContain(h);
      }

      const code = recoveryCodes[0]!;
      const recovered = await auth.login({
        identifier: handle,
        password: 'correct horse battery staple',
        totpCode: code,
      });
      const principal = await verifyAccessToken(recovered.accessToken, tokenConfig);
      expect(principal.mfa).toBe(true);

      await expect(auth.login({ identifier: handle, password: 'correct horse battery staple', totpCode: code })).rejects.toMatchObject({
        code: 'auth.mfa_invalid',
      });

      const remaining = await db.sql<Array<{ recovery_code_hashes: unknown }>>`
        SELECT recovery_code_hashes FROM users WHERE id = ${session.userId}
      `;
      expect(normalizeStringList(remaining[0]!.recovery_code_hashes)).toHaveLength(recoveryCodes.length - 1);

      const withTotp = await auth.login({
        identifier: handle,
        password: 'correct horse battery staple',
        totpCode: totpNext(secret),
      });
      expect((await verifyAccessToken(withTotp.accessToken, tokenConfig)).mfa).toBe(true);
    });
  });

  describe('WebAuthn registration + assertion', () => {


    const enrolKey = async (userId: string) => {
      const authenticator = softAuthenticator();
      const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
      await auth.confirmWebauthnRegistration(userId, PASSWORD_SESSION, authenticator.registrationResponse(options.challenge));
      return authenticator;
    };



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


    it('removes an enrolled credential and will not let a stranger retire it', async () => {
      const owner = await register();
      const stranger = await register();
      const authenticator = softAuthenticator();
      const options = await auth.startWebauthnRegistration(owner.userId, PASSWORD_SESSION);
      const enrolled = await auth.confirmWebauthnRegistration(
        owner.userId,
        PASSWORD_SESSION,
        authenticator.registrationResponse(options.challenge),
      );

      expect(await auth.listWebauthnCredentials(owner.userId, 200)).toHaveLength(1);
      expect(await auth.removeWebauthnCredential(stranger.userId, MFA_SESSION, enrolled.credentialId)).toBe(false);
      expect(await auth.listWebauthnCredentials(owner.userId, 200)).toHaveLength(1);

      expect(await auth.removeWebauthnCredential(owner.userId, MFA_SESSION, enrolled.credentialId)).toBe(true);
      expect(await auth.listWebauthnCredentials(owner.userId, 200)).toHaveLength(0);
      expect(await auth.removeWebauthnCredential(owner.userId, MFA_SESSION, enrolled.credentialId)).toBe(false);

      const handle = (await db.sql<Array<{ handle: string }>>`SELECT handle FROM users WHERE id = ${owner.userId}`)[0]!.handle;
      const authOptions = await auth.startWebauthnAuthentication(handle);
      expect(authOptions.allowCredentials!.map((c) => c.id)).not.toContain(enrolled.credentialId);
    });
  });


  describe('API keys', () => {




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
          VALUES (${session.userId}, 'x', ${'h' + Date.now()}, 'ifc_x', ARRAY['trade:withdraw'])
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
        VALUES (${session.userId}, 'pay_x', ${'hp' + Date.now()}, 'ifc_p', ARRAY['pay:payout'])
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
            VALUES (${session.userId}, ${'desk_' + scope}, ${'hd' + scope + Date.now()}, 'ifc_d', ${[scope]})
          `,
        ).rejects.toThrow(/api_keys_no_withdraw_ck/);
      }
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



  describe('KYC review flow', () => {



    it('refuses a blank or whitespace reviewerId on approve and reject', async () => {
      const session = await register();
      const submitted = await auth.submitKyc({ userId: session.userId, tier: 'basic', jurisdiction: 'DE' });

      for (const blank of ['', '   ', '\t\n']) {
        await expect(auth.approveKycRecord({ recordId: submitted.id, reviewerId: blank, approvalParties: [] })).rejects.toMatchObject({
          code: 'auth.kyc_reviewer_required',
        });
        await expect(
          auth.rejectKycRecord({
            recordId: submitted.id,
            reviewerId: blank,
            reasonCode: 'document_unreadable',
            approvalParties: [],
          }),
        ).rejects.toMatchObject({ code: 'auth.kyc_reviewer_required' });
      }

      expect(await auth.kycTier(session.userId)).toBe('none');
      expect(await auth.getKycRecord(submitted.id)).toMatchObject({ status: 'pending', reviewedBy: null });
    });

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


    it('still refuses an unconfigured sanctions list for a verified identity', async () => {
      const session = await register();
      await grantKyc(session.userId, 'full');
      expect(screeningFailClosedFromEnv({})).toBe(true);
      const decision = checkAccess({
        module: 'bank',
        region: 'DE',
        plane: 'fiat',
        kycTier: await auth.kycTier(session.userId),
        screening: UNSET_SCREENING_LIST,
        screeningFailClosed: screeningFailClosedFromEnv({}),
      });
      expect(decision.allowed).toBe(false);
      expect(decision.code).toBe('denied.screening_unconfigured');
      expect(decision.screening.listConfigured).toBe(false);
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

    it('refuses an unknown record rather than creating one', async () => {
      await expect(
        auth.approveKycRecord({ recordId: '00000000-0000-4000-8000-000000000000', reviewerId: 'op', approvalParties: [] }),
      ).rejects.toMatchObject({
        code: 'auth.not_found',
      });
    });





  });



  describe('§4.4 exit criteria', () => {


    it('a verified user passes the jurisdiction matrix that an unverified one fails', async () => {
      const session = await register();

      expect(
        checkAccess({
          screeningFailClosed: false,
          module: 'bank',
          region: 'DE',
          plane: 'fiat',
          kycTier: await auth.kycTier(session.userId),
        }).allowed,
      ).toBe(false);

      await grantKyc(session.userId, 'full');

      expect(
        checkAccess({
          screeningFailClosed: false,
          module: 'bank',
          region: 'DE',
          plane: 'fiat',
          kycTier: await auth.kycTier(session.userId),
        }).allowed,
      ).toBe(true);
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
