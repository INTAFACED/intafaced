import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { z } from 'zod';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type Context } from '@intafaced/contracts';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthError, AuthService } from './auth-service.js';
import { syncNavigatorSessionOpen } from '../agents/navigator-session-projection-sync.js';
import { SqlCustomerStepUpStore } from './customer-step-up-store.js';
import { SecurityStepUp } from './security-step-up.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { createEnrollPasskeyRouter } from '../enroll-passkey-router.js';
import { createUnenrollPasskeyRouter } from '../unenroll-passkey-router.js';
import { totp } from './totp.js';
import { encodeCbor } from './cbor.js';
import { b64urlEncode, buildAuthenticatorData, buildClientDataJSON, coseKeyFromJwk, type RegistrationResponseJSON } from './webauthn.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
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

function softAuthenticator() {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const cose = coseKeyFromJwk(publicKey.export({ format: 'jwk' }) as { x: string; y: string });
  const credId = randomBytes(16);
  return {
    registrationResponse(challenge: string): Omit<RegistrationResponseJSON, 'clientExtensionResults'> {
      const clientDataJSON = buildClientDataJSON({ type: 'webauthn.create', challenge, origin: webauthnConfig.origin });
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
  };
}

const EmailRow = z.object({ email: z.string() });
const ProjectionRow = z.object({ session_id: z.string(), status: z.string() });

const PASSWORD_SESSION = { mfa: false, privileged: false } as const;

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('factor gate (Postgres unavailable — start docker compose)', () => {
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
  const stepUpStore = new SqlCustomerStepUpStore(db.sql);
  const approvals = new ActionApprovalService(
    new SqlActionApprovalStore(db.sql),
    { ttlSeconds: 60 },
    () => new Date(),
    (row, at) => stepUpStore.auditConsumed({ ...row, at }),
  );
  const securityStepUp = new SecurityStepUp({
    sql: db.sql,
    approvals,
    secondFactor: (userId) => auth.customerStepUpMaterial(userId, 'security_change'),
  });
  await rank.seedTiers();

  let counter = 0;
  const register = async () => {
    const handle = `fg${process.pid}${++counter}`;
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  async function ctx(
    userId: string,
    opts: { mfa: boolean; sessionId?: string; extraScopes?: string[]; apiKeyId?: string; subAccountId?: string },
  ): Promise<Context> {
    const sid = opts.sessionId ?? randomUUID();
    if (!opts.sessionId) {
      await db.sql`
        INSERT INTO sessions (id, user_id, refresh_hash, family_id, mfa, expires_at)
        VALUES (${sid}, ${userId}, ${randomBytes(32).toString('hex')}, ${randomUUID()}, ${opts.mfa}, now() + interval '1 day')`;
    }
    const { token } = await issueAccessToken(
      {
        userId,
        sessionId: sid,
        scopes: [...SESSION_SCOPES, ...(opts.extraScopes ?? [])],
        tier: 'none',
        mfa: opts.mfa,
        ...(opts.apiKeyId ? { apiKeyId: opts.apiKeyId } : {}),
        ...(opts.subAccountId ? { subAccountId: opts.subAccountId } : {}),
      },
      tokenConfig,
    );
    return { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'req-1' };
  }

  const identity = (privilegedUserIds: string[] = []) =>
    createIdentityRouter(auth, rank, { webauthnEnabled: true, privilegedUserIds, securityStepUp });
  const asPassword = async (userId: string, privileged: string[] = [], extraScopes: string[] = []) =>
    identity(privileged).createCaller(await ctx(userId, { mfa: false, extraScopes }));

  const forbiddenWith = (code: string) => ({ code: 'FORBIDDEN', cause: { code } });
  const preconditionWith = (code: string) => ({ code: 'PRECONDITION_FAILED', cause: { code } });

  const factors = async (userId: string) => {
    const [row] = await db.sql<Array<{ totp: boolean; passkeys: number }>>`
      SELECT totp_secret IS NOT NULL AS totp, jsonb_array_length(webauthn_creds)::int AS passkeys FROM users WHERE id = ${userId}`;
    return row!;
  };

  async function accountWithPasskey() {
    const { userId } = await register();
    const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
    await auth.confirmWebauthnRegistration(userId, PASSWORD_SESSION, softAuthenticator().registrationResponse(options.challenge));
    return userId;
  }

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('the first factor', () => {
    it('adding a first passkey through webauthn.registerVerify revokes every other session and keeps the enrolling one', async () => {
      const session = await register();
      const [user] = EmailRow.array().parse(await db.sql`SELECT email FROM users WHERE id = ${session.userId}`);
      const stolen = await auth.login({ identifier: user!.email, password: 'correct horse battery staple' });
      const otherAccount = await register();
      await syncNavigatorSessionOpen(db.sql, stolen.sessionId, session.userId);
      await syncNavigatorSessionOpen(db.sql, session.sessionId, session.userId);

      const api = identity().createCaller(await ctx(session.userId, { mfa: false, sessionId: session.sessionId }));
      const options = await api.webauthn.registerOptions();
      await api.webauthn.registerVerify(softAuthenticator().registrationResponse(options.challenge));

      const projections = ProjectionRow.array().parse(
        await db.sql`
          SELECT session_id, status FROM navigator_session_projections
           WHERE session_id IN (${stolen.sessionId}, ${session.sessionId})
        `,
      );
      expect(new Map(projections.map((r) => [r.session_id, r.status]))).toEqual(
        new Map([
          [stolen.sessionId, 'closed'],
          [session.sessionId, 'open'],
        ]),
      );
      await expect(auth.refresh(stolen.refreshToken)).rejects.toBeInstanceOf(AuthError);
      await expect(auth.refresh(session.refreshToken)).resolves.toBeDefined();
      await expect(auth.refresh(otherAccount.refreshToken)).resolves.toBeDefined();
    });

    it('adding a first passkey through enrollPasskey revokes every other session and keeps the enrolling one', async () => {
      const session = await register();
      const [user] = EmailRow.array().parse(await db.sql`SELECT email FROM users WHERE id = ${session.userId}`);
      const stolen = await auth.login({ identifier: user!.email, password: 'correct horse battery staple' });
      const otherAccount = await register();
      await syncNavigatorSessionOpen(db.sql, stolen.sessionId, session.userId);
      await syncNavigatorSessionOpen(db.sql, session.sessionId, session.userId);

      const enrollRouter = createEnrollPasskeyRouter(
        db.sql,
        { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
        [],
        {},
        securityStepUp,
      );
      const api = enrollRouter.createCaller(await ctx(session.userId, { mfa: false, sessionId: session.sessionId }));
      const options = await api.beginEnrollPasskey();
      await api.enrollPasskey(softAuthenticator().registrationResponse(options.challenge));

      const projections = ProjectionRow.array().parse(
        await db.sql`
          SELECT session_id, status FROM navigator_session_projections
           WHERE session_id IN (${stolen.sessionId}, ${session.sessionId})
        `,
      );
      expect(new Map(projections.map((r) => [r.session_id, r.status]))).toEqual(
        new Map([
          [stolen.sessionId, 'closed'],
          [session.sessionId, 'open'],
        ]),
      );
      await expect(auth.refresh(stolen.refreshToken)).rejects.toBeInstanceOf(AuthError);
      await expect(auth.refresh(session.refreshToken)).resolves.toBeDefined();
      await expect(auth.refresh(otherAccount.refreshToken)).resolves.toBeDefined();
    });

    it('cannot be doubled up: two parallel first-factor enrolments under one password session add only one', async () => {
      const { userId } = await register();
      const api = await asPassword(userId);
      const started = await api.totp.enrol();
      const options = await api.webauthn.registerOptions();
      const passkey = softAuthenticator().registrationResponse(options.challenge);

      const results = await Promise.allSettled([
        api.totp.confirm({ secret: started.secret, code: totp(started.secret) }),
        api.webauthn.registerVerify(passkey),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toMatchObject(preconditionWith('identity.step_up_required'));
      const now = await factors(userId);
      expect(Number(now.totp) + now.passkeys).toBe(1);
    });
  });

  describe('privileged identities', () => {
    it('refuse a password-only first factor with a typed code (founder pair)', async () => {
      const { userId } = await register();
      const api = await asPassword(userId, [userId]);
      for (const attempt of [() => api.totp.enrol(), () => api.webauthn.registerOptions()]) {
        await expect(attempt()).rejects.toMatchObject(forbiddenWith('auth.privileged_enrolment_requires_invite'));
      }
      const { secret } = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
      await expect(api.totp.confirm({ secret, code: totp(secret) })).rejects.toMatchObject(
        forbiddenWith('auth.privileged_enrolment_requires_invite'),
      );
      expect(await factors(userId)).toEqual({ totp: false, passkeys: 0 });
    });

    it('refuse the same for any principal carrying an admin:* scope', async () => {
      const { userId } = await register();
      const api = await asPassword(userId, [], ['admin:read']);
      await expect(api.totp.enrol()).rejects.toMatchObject(forbiddenWith('auth.privileged_enrolment_requires_invite'));
    });
  });

  describe('API-key and sub-account principals', () => {
    const delegates = [
      ['an API key', { apiKeyId: randomUUID() }],
      ['a sub-account', { subAccountId: randomUUID() }],
    ] as const;

    for (const [name, delegate] of delegates) {
      it(`refuse ${name} adding even a first factor, with or without an mfa claim`, async () => {
        const { userId } = await register();
        const rp = { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin };
        for (const mfa of [false, true]) {
          const c = await ctx(userId, { mfa, ...delegate });
          const api = identity().createCaller(c);
          await expect(api.totp.enrol()).rejects.toMatchObject(forbiddenWith('auth.mfa_required'));
          await expect(api.webauthn.registerOptions()).rejects.toMatchObject(forbiddenWith('auth.mfa_required'));
          await expect(
            createEnrollPasskeyRouter(db.sql, rp, [], {}, securityStepUp).createCaller(c).beginEnrollPasskey(),
          ).rejects.toMatchObject(forbiddenWith('auth.mfa_required'));
        }
        const { secret } = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
        const api = identity().createCaller(await ctx(userId, { mfa: false, ...delegate }));
        await expect(api.totp.confirm({ secret, code: totp(secret) })).rejects.toMatchObject(forbiddenWith('auth.mfa_required'));
        const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
        await expect(api.webauthn.registerVerify(softAuthenticator().registrationResponse(options.challenge))).rejects.toMatchObject(
          forbiddenWith('auth.mfa_required'),
        );
        expect(await factors(userId)).toEqual({ totp: false, passkeys: 0 });
      });

      it(`refuse ${name} removing a factor, even with an mfa claim`, async () => {
        const userId = await accountWithPasskey();
        const [row] = await db.sql<Array<{ credentialId: string }>>`
          SELECT webauthn_creds->0->>'credentialId' AS "credentialId" FROM users WHERE id = ${userId}`;
        const credentialId = row!.credentialId;
        const c = await ctx(userId, { mfa: true, ...delegate });
        await expect(identity().createCaller(c).webauthn.remove({ credentialId })).rejects.toMatchObject(
          forbiddenWith('auth.mfa_required'),
        );
        await expect(
          createUnenrollPasskeyRouter(db.sql, securityStepUp).createCaller(c).unenrollPasskey({ credentialId }),
        ).rejects.toMatchObject(forbiddenWith('auth.mfa_required'));
        expect(await factors(userId)).toEqual({ totp: false, passkeys: 1 });
      });
    }
  });
}
