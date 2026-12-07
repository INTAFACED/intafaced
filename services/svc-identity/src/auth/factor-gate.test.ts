import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { z } from 'zod';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { mergeRouters, type Context, type SamePersonActionType } from '@intafaced/contracts';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthError, AuthService } from './auth-service.js';
import { syncNavigatorSessionOpen } from '../agents/navigator-session-projection-sync.js';
import { CustomerStepUpService } from './customer-step-up.js';
import { SqlCustomerStepUpStore } from './customer-step-up-store.js';
import { SecurityStepUp } from './security-step-up.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { createEnrollPasskeyRouter } from '../enroll-passkey-router.js';
import { createUnenrollPasskeyRouter } from '../unenroll-passkey-router.js';
import { createStepUpRouter } from '../step-up-router.js';
import { totp } from './totp.js';
import { encodeCbor } from './cbor.js';
import { b64urlEncode, buildAuthenticatorData, buildClientDataJSON, coseKeyFromJwk, type RegistrationResponseJSON } from './webauthn.js';

/**
 * Adding or removing a second factor requires a fresh action-bound step-up (never just
 * `mfa: true` on the session), except the FIRST factor on an account that has none (and
 * not even that for privileged identities or delegated principals).
 *
 * Real Postgres + the real routers + real signed access tokens + real customer step-up.
 */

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
const VERIFIED_STEP_UP = { mfa: true, privileged: false, stepUpVerified: true } as const;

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
  const customerStepUp = new CustomerStepUpService(db.sql, stepUpStore, auth);
  const securityStepUp = new SecurityStepUp({
    sql: db.sql,
    approvals,
    secondFactor: (userId) => auth.customerStepUpMaterial(userId, 'security_change'),
  });
  const stepUpRouter = createStepUpRouter(customerStepUp);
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
  const asMfa = async (userId: string) => identity().createCaller(await ctx(userId, { mfa: true }));

  /** Delegated / privileged refusals: 403 FORBIDDEN + typed code. */
  const forbiddenWith = (code: string) => ({ code: 'FORBIDDEN', cause: { code } });
  /** Step-up / security-lock refusals: 412 PRECONDITION_FAILED + typed code. */
  const preconditionWith = (code: string) => ({ code: 'PRECONDITION_FAILED', cause: { code } });

  const factors = async (userId: string) => {
    const [row] = await db.sql<Array<{ totp: boolean; passkeys: number }>>`
      SELECT totp_secret IS NOT NULL AS totp, jsonb_array_length(webauthn_creds)::int AS passkeys FROM users WHERE id = ${userId}`;
    return row!;
  };

  /** An account whose only factor is a passkey. */
  async function accountWithPasskey() {
    const { userId } = await register();
    const options = await auth.startWebauthnRegistration(userId, PASSWORD_SESSION);
    await auth.confirmWebauthnRegistration(userId, PASSWORD_SESSION, softAuthenticator().registrationResponse(options.challenge));
    return userId;
  }

  /** An account whose only factor is TOTP (returns secret for minting fresh step-ups). */
  async function accountWithTotp() {
    const { userId } = await register();
    const { secret } = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
    // Confirm on the previous 30s window so steps 0 and +1 remain unused for two step-ups in one test.
    const prev = (Math.floor(Date.now() / 30_000) - 1) * 30_000;
    await auth.confirmTotpEnrolment(userId, PASSWORD_SESSION, secret, totp(secret, { at: new Date(prev) }));
    return { userId, secret };
  }

  let totpOffset = 0;
  async function mintStepUp(
    c: Context,
    secret: string,
    scope: SamePersonActionType,
    purpose: string,
    target: string,
    fields: Record<string, string>,
  ) {
    const caller = stepUpRouter.createCaller(c);
    const begun = await caller.stepUp.begin({ scope, purpose, target, fields });
    const step = Math.floor(Date.now() / 30_000) + totpOffset++;
    const done = await caller.stepUp.complete({ challengeId: begun.challengeId, totpCode: totp(secret, { at: new Date(step * 30_000) }) });
    return done.stepUpApprovalId;
  }

  beforeEach(async () => {
    bus.reset();
    totpOffset = 0;
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('adding a factor on an account that already has one', () => {
    it('refuses TOTP enrol and confirm without a step-up (both mfa: false and mfa: true sessions)', async () => {
      const userId = await accountWithPasskey();
      for (const caller of [await asPassword(userId), await asMfa(userId)]) {
        await expect(caller.totp.enrol()).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
        const { secret } = await auth.startTotpEnrolment(userId, VERIFIED_STEP_UP);
        await expect(caller.totp.confirm({ secret, code: totp(secret) })).rejects.toMatchObject(
          preconditionWith('identity.step_up_required'),
        );
      }
      expect(await factors(userId)).toEqual({ totp: false, passkeys: 1 });
    });

    it("refuses an attacker's passkey without a step-up (even on an mfa: true session)", async () => {
      const userId = await accountWithPasskey();
      for (const caller of [await asPassword(userId), await asMfa(userId)]) {
        await expect(caller.webauthn.registerOptions()).rejects.toMatchObject(preconditionWith('identity.step_up_required'));

        const options = await auth.startWebauthnRegistration(userId, VERIFIED_STEP_UP);
        const stolen = softAuthenticator().registrationResponse(options.challenge);
        await expect(
          caller.webauthn.registerVerify({ ...stolen, response: { ...stolen.response, transports: ['internal'] } }),
        ).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
      }
      expect(await factors(userId)).toEqual({ totp: false, passkeys: 1 });
    });

    it('refuses a passkey without a step-up when the account has TOTP', async () => {
      const { userId } = await accountWithTotp();
      for (const caller of [await asPassword(userId), await asMfa(userId)]) {
        await expect(caller.webauthn.registerOptions()).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
      }
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 0 });
    });

    it('also refuses on the top-level passkey enrol route without a step-up, and passes with one', async () => {
      const { userId, secret } = await accountWithTotp();
      const router = createEnrollPasskeyRouter(
        db.sql,
        { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
        [],
        {},
        securityStepUp,
      );
      const noStepUp = await ctx(userId, { mfa: true });
      await expect(router.createCaller(noStepUp).beginEnrollPasskey()).rejects.toMatchObject(preconditionWith('identity.step_up_required'));

      const clientRequestId = randomUUID();
      const stepUpApprovalId = await mintStepUp(noStepUp, secret, 'identity.step_up.passkey_add', 'account.passkey.add', clientRequestId, {
        label: '',
        clientRequestId,
      });
      await expect(
        router.createCaller(noStepUp).beginEnrollPasskey({ label: '', clientRequestId, stepUpApprovalId }),
      ).resolves.toBeTruthy();
    });

    it('refuses the top-level enrollPasskey write without a step-up before the challenge is spent', async () => {
      const { userId, secret } = await accountWithTotp();
      const router = createEnrollPasskeyRouter(
        db.sql,
        { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
        [],
        {},
        securityStepUp,
      );
      const ownerCtx = await ctx(userId, { mfa: true });
      const clientRequestId = randomUUID();
      const stepUpApprovalId = await mintStepUp(ownerCtx, secret, 'identity.step_up.passkey_add', 'account.passkey.add', clientRequestId, {
        label: '',
        clientRequestId,
      });
      const owner = router.createCaller(ownerCtx);
      const options = await owner.beginEnrollPasskey({ label: '', clientRequestId, stepUpApprovalId });
      const response = softAuthenticator().registrationResponse(options.challenge);

      const attacker = router.createCaller(await ctx(userId, { mfa: true }));
      await expect(attacker.enrollPasskey(response)).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 0 });

      // The refusal is the gate, not a bad ceremony: the same response passes with the fresh step-up.
      await expect(owner.enrollPasskey({ ...response, label: '', clientRequestId, stepUpApprovalId })).resolves.toMatchObject({
        credentialId: response.id,
      });
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 1 });
    });

    it('allows adding a passkey with a fresh passkey_add step-up on an account with TOTP', async () => {
      const { userId, secret } = await accountWithTotp();
      const ownerCtx = await ctx(userId, { mfa: false });
      const user = identity().createCaller(ownerCtx);
      const clientRequestId = randomUUID();
      const stepUpApprovalId = await mintStepUp(ownerCtx, secret, 'identity.step_up.passkey_add', 'account.passkey.add', clientRequestId, {
        label: '',
        clientRequestId,
      });
      const options = await user.webauthn.registerOptions({ label: '', clientRequestId, stepUpApprovalId });
      await user.webauthn.registerVerify({
        ...softAuthenticator().registrationResponse(options.challenge),
        label: '',
        clientRequestId,
        stepUpApprovalId,
      });
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 1 });
    });
  });

  describe('the first factor', () => {
    it('is allowed on a password-only session for an ordinary account (TOTP)', async () => {
      const { userId } = await register();
      const api = await asPassword(userId);
      const started = await api.totp.enrol();
      await expect(api.totp.confirm({ secret: started.secret, code: totp(started.secret) })).resolves.toEqual({ ok: true });
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 0 });
    });

    it('is allowed on a password-only session for an ordinary account (passkey)', async () => {
      const { userId } = await register();
      const api = await asPassword(userId);
      const options = await api.webauthn.registerOptions();
      await api.webauthn.registerVerify(softAuthenticator().registrationResponse(options.challenge));
      expect(await factors(userId)).toEqual({ totp: false, passkeys: 1 });
    });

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

    it('a failed first-passkey enrolment revokes no sessions (both doors)', async () => {
      const session = await register();
      const [user] = EmailRow.array().parse(await db.sql`SELECT email FROM users WHERE id = ${session.userId}`);
      const otherSession = await auth.login({ identifier: user!.email, password: 'correct horse battery staple' });
      const ownerCtx = await ctx(session.userId, { mfa: false, sessionId: session.sessionId });
      const badResponse = softAuthenticator().registrationResponse('not-an-issued-challenge');

      await expect(identity().createCaller(ownerCtx).webauthn.registerVerify(badResponse)).rejects.toBeDefined();
      const enrollRouter = createEnrollPasskeyRouter(
        db.sql,
        { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
        [],
        {},
        securityStepUp,
      );
      await expect(enrollRouter.createCaller(ownerCtx).enrollPasskey(badResponse)).rejects.toBeDefined();

      await expect(auth.refresh(otherSession.refreshToken)).resolves.toBeDefined();
    });

    it('adding a passkey when the account already has a second factor leaves other sessions live (both doors)', async () => {
      const sessionA = await register();
      const { secret, recoveryCodes } = await auth.startTotpEnrolment(sessionA.userId, PASSWORD_SESSION);
      const prev = (Math.floor(Date.now() / 30_000) - 1) * 30_000;
      await auth.confirmTotpEnrolment(sessionA.userId, PASSWORD_SESSION, secret, totp(secret, { at: new Date(prev) }));
      const [user] = EmailRow.array().parse(await db.sql`SELECT email FROM users WHERE id = ${sessionA.userId}`);
      const sessionB = await auth.login({
        identifier: user!.email,
        password: 'correct horse battery staple',
        totpCode: recoveryCodes[0],
      });

      const ctxA = await ctx(sessionA.userId, { mfa: true, sessionId: sessionA.sessionId });
      const req1 = randomUUID();
      const approval1 = await mintStepUp(ctxA, secret, 'identity.step_up.passkey_add', 'account.passkey.add', req1, {
        label: '',
        clientRequestId: req1,
      });
      const idApi = identity().createCaller(ctxA);
      const opts1 = await idApi.webauthn.registerOptions({ label: '', clientRequestId: req1, stepUpApprovalId: approval1 });
      await idApi.webauthn.registerVerify({
        ...softAuthenticator().registrationResponse(opts1.challenge),
        label: '',
        clientRequestId: req1,
        stepUpApprovalId: approval1,
      });

      const refreshedB = await auth.refresh(sessionB.refreshToken);
      expect(refreshedB.refreshToken).toBeTruthy();

      const req2 = randomUUID();
      const approval2 = await mintStepUp(ctxA, secret, 'identity.step_up.passkey_add', 'account.passkey.add', req2, {
        label: '',
        clientRequestId: req2,
      });
      const enrollRouter = createEnrollPasskeyRouter(
        db.sql,
        { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
        [],
        {},
        securityStepUp,
      );
      const enrollApi = enrollRouter.createCaller(ctxA);
      const opts2 = await enrollApi.beginEnrollPasskey({ label: '', clientRequestId: req2, stepUpApprovalId: approval2 });
      await enrollApi.enrollPasskey({
        ...softAuthenticator().registrationResponse(opts2.challenge),
        label: '',
        clientRequestId: req2,
        stepUpApprovalId: approval2,
      });

      await expect(auth.refresh(refreshedB.refreshToken)).resolves.toBeDefined();
    });

    it('cannot be doubled up: two parallel first-factor enrolments under one password session add only one', async () => {
      const { userId } = await register();
      const api = await asPassword(userId);
      // Both ceremonies are prepared while the account still has no factor.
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
      // The write path itself refuses too, not only the options step.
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

    it('still need a fresh step-up for a further factor once they have one', async () => {
      const userId = await accountWithPasskey();
      const api = await asPassword(userId, [userId]);
      await expect(api.totp.enrol()).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
    });

    it('keep ordinary first-factor enrolment for customers who are not in the pair', async () => {
      const { userId } = await register();
      const other = randomUUID();
      const api = await asPassword(userId, [other]);
      await expect(api.totp.enrol()).resolves.toMatchObject({ secret: expect.any(String) });
    });
  });

  describe('removing a factor', () => {
    it('needs a fresh passkey_remove step-up even on an mfa: true session', async () => {
      const { userId, secret } = await accountWithTotp();
      const ownerCtx = await ctx(userId, { mfa: true });
      const user = identity().createCaller(ownerCtx);
      // Add a passkey first via step-up.
      const addReq = randomUUID();
      const addApproval = await mintStepUp(ownerCtx, secret, 'identity.step_up.passkey_add', 'account.passkey.add', addReq, {
        label: '',
        clientRequestId: addReq,
      });
      const options = await user.webauthn.registerOptions({ label: '', clientRequestId: addReq, stepUpApprovalId: addApproval });
      const { credentialId } = await user.webauthn.registerVerify({
        ...softAuthenticator().registrationResponse(options.challenge),
        label: '',
        clientRequestId: addReq,
        stepUpApprovalId: addApproval,
      });

      // Without step-up, both mfa: false and mfa: true are refused before any lookup.
      for (const caller of [await asPassword(userId), user]) {
        await expect(caller.webauthn.remove({ credentialId })).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
        await expect(caller.webauthn.remove({ credentialId: 'nope' })).rejects.toMatchObject(preconditionWith('identity.step_up_required'));
      }
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 1 });

      const unenroll = createUnenrollPasskeyRouter(db.sql, securityStepUp);
      await expect(unenroll.createCaller(ownerCtx).unenrollPasskey({ credentialId })).rejects.toMatchObject(
        preconditionWith('identity.step_up_required'),
      );
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 1 });

      // With a fresh passkey_remove step-up, removal succeeds.
      const rmReq = randomUUID();
      const rmApproval = await mintStepUp(ownerCtx, secret, 'identity.step_up.passkey_remove', 'account.passkey.remove', credentialId, {
        credentialId,
        clientRequestId: rmReq,
      });
      await expect(user.webauthn.remove({ credentialId, clientRequestId: rmReq, stepUpApprovalId: rmApproval })).resolves.toEqual({
        removed: true,
      });
      expect(await factors(userId)).toEqual({ totp: true, passkeys: 0 });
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
        // The write paths refuse too, holding a valid pending secret / challenge.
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

  it('merges cleanly with the top-level routers (no procedure name clash)', () => {
    expect(() =>
      mergeRouters(
        identity(),
        createEnrollPasskeyRouter(
          db.sql,
          { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin },
          [],
          {},
          securityStepUp,
        ),
        createUnenrollPasskeyRouter(db.sql, securityStepUp),
      ),
    ).not.toThrow();
  });
}
