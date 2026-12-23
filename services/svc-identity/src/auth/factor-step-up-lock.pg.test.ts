import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type Context, type SamePersonActionType } from '@intafaced/contracts';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthService } from './auth-service.js';
import { CustomerStepUpService } from './customer-step-up.js';
import { SqlCustomerStepUpStore } from './customer-step-up-store.js';
import { SecurityLock } from './security-lock.js';
import { SecurityStepUp } from './security-step-up.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { createEnrollPasskeyRouter } from '../enroll-passkey-router.js';
import { createUnenrollPasskeyRouter } from '../unenroll-passkey-router.js';
import { createStepUpRouter } from '../step-up-router.js';
import { createSecurityLockRouter } from '../security-lock-router.js';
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
  secret: 'an-identity-step-up-lock-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const rp = { rpId: 'localhost', rpName: 'INTAFACED', origin: webauthnConfig.origin };

function softAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const cose = coseKeyFromJwk(publicKey.export({ format: 'jwk' }) as { x: string; y: string });
  const credId = randomBytes(16);
  let signCount = 0;
  return {
    credentialId: b64urlEncode(credId),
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
    assertionResponse(challenge: string) {
      signCount += 1;
      const clientDataJSON = buildClientDataJSON({ type: 'webauthn.get', challenge, origin: webauthnConfig.origin });
      const authenticatorData = buildAuthenticatorData({ rpID: webauthnConfig.rpID, counter: signCount });
      const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
      const signature = sign('sha256', Buffer.concat([authenticatorData, clientDataHash]), privateKey);
      return {
        id: b64urlEncode(credId),
        rawId: b64urlEncode(credId),
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64urlEncode(clientDataJSON),
          authenticatorData: b64urlEncode(authenticatorData),
          signature: b64urlEncode(signature),
        },
        clientExtensionResults: {},
      };
    },
  };
}

const FIRST_FACTOR = { mfa: false, privileged: false } as const;
const VERIFIED_FACTOR = { mfa: true, privileged: false, stepUpVerified: true } as const;

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('factor step-up and security lock (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_factor_step_up_lock',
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
    () => new Date('2026-06-01T00:00:00.000Z'),
    (row, at) => stepUpStore.auditConsumed({ ...row, at }),
  );
  const customerStepUp = new CustomerStepUpService(db.sql, stepUpStore, auth);
  const securityStepUp = new SecurityStepUp({
    sql: db.sql,
    approvals,
    secondFactor: (userId) => auth.customerStepUpMaterial(userId, 'security_change'),
  });
  const securityLock = new SecurityLock(db.sql, 600);
  const stepUpRouter = createStepUpRouter(customerStepUp);
  await rank.seedTiers();

  let counter = 0;
  const register = async () => {
    const handle = `fsl${process.pid}${++counter}`;
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  async function sessionCtx(userId: string, mfa = true): Promise<Context> {
    const sid = randomUUID();
    await db.sql`
      INSERT INTO sessions (id, user_id, refresh_hash, family_id, mfa, expires_at)
      VALUES (${sid}, ${userId}, ${randomBytes(32).toString('hex')}, ${randomUUID()}, ${mfa}, now() + interval '1 day')`;
    const { token } = await issueAccessToken({ userId, sessionId: sid, scopes: [...SESSION_SCOPES], tier: 'none', mfa }, tokenConfig);
    return { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'req-fsl' };
  }

  const callersFor = (c: Context) => ({
    id: createIdentityRouter(auth, rank, { webauthnEnabled: true, securityStepUp }).createCaller(c),
    enroll: createEnrollPasskeyRouter(db.sql, rp, [], {}, securityStepUp).createCaller(c),
    unenroll: createUnenrollPasskeyRouter(db.sql, securityStepUp).createCaller(c),
    stepUp: stepUpRouter.createCaller(c),
  });

  const stateOf = async (userId: string) => {
    const [row] = await db.sql<Array<{ totp: boolean; credIds: string[] }>>`
      SELECT totp_secret IS NOT NULL AS totp,
             COALESCE(ARRAY(SELECT c->>'credentialId' FROM jsonb_array_elements(webauthn_creds) AS c), ARRAY[]::text[]) AS "credIds"
        FROM users WHERE id = ${userId}`;
    return row!;
  };

  async function accountWithPasskey() {
    const { userId } = await register();
    const key = softAuthenticator();
    const options = await auth.startWebauthnRegistration(userId, FIRST_FACTOR);
    const { credentialId } = await auth.confirmWebauthnRegistration(userId, FIRST_FACTOR, key.registrationResponse(options.challenge));
    return { userId, credentialId, key };
  }

  async function mintWithPasskey(
    c: Context,
    key: ReturnType<typeof softAuthenticator>,
    scope: SamePersonActionType,
    purpose: string,
    target: string,
    fields: Record<string, string>,
  ) {
    const stepUpApi = stepUpRouter.createCaller(c);
    const begun = await stepUpApi.stepUp.begin({ scope, purpose, target, fields });
    expect(begun.webauthn).toBeTruthy();
    const done = await stepUpApi.stepUp.complete({
      challengeId: begun.challengeId,
      webauthn: key.assertionResponse(begun.webauthn!.challenge),
    });
    return done.stepUpApprovalId;
  }

  const precondition = (code: string) => ({ code: 'PRECONDITION_FAILED', cause: { code } });

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  it('refuses stolen mfa:true session without a fresh step-up on every add/remove passkey and TOTP enrol door', async () => {
    const { userId, credentialId } = await accountWithPasskey();
    const { id, enroll, unenroll } = callersFor(await sessionCtx(userId, true));

    const webauthnOpts = await auth.startWebauthnRegistration(userId, VERIFIED_FACTOR);
    const webauthnResp = softAuthenticator().registrationResponse(webauthnOpts.challenge);
    const totpStarted = await auth.startTotpEnrolment(userId, VERIFIED_FACTOR);

    await expect(id.webauthn.registerOptions()).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.webauthn.registerVerify(webauthnResp)).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(enroll.beginEnrollPasskey()).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(enroll.enrollPasskey(webauthnResp)).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.webauthn.remove({ credentialId })).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(unenroll.unenrollPasskey({ credentialId })).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.totp.enrol()).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.totp.confirm({ secret: totpStarted.secret, code: totp(totpStarted.secret) })).rejects.toMatchObject(
      precondition('identity.step_up_required'),
    );

    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [credentialId] });
  });

  it('refuses wrong-scope and wrong-target step-ups without modifying factors', async () => {
    const { userId, credentialId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, true);
    const { id, unenroll } = callersFor(c);

    const reqId = randomUUID();
    const addApproval = await mintWithPasskey(c, key, 'identity.step_up.passkey_add', 'account.passkey.add', reqId, {
      label: '',
      clientRequestId: reqId,
    });
    const totpStarted = await auth.startTotpEnrolment(userId, VERIFIED_FACTOR);
    await expect(
      id.totp.confirm({
        secret: totpStarted.secret,
        code: totp(totpStarted.secret),
        clientRequestId: reqId,
        stepUpApprovalId: addApproval,
      }),
    ).rejects.toMatchObject(precondition('identity.step_up_target'));
    await expect(id.webauthn.remove({ credentialId, clientRequestId: reqId, stepUpApprovalId: addApproval })).rejects.toMatchObject(
      precondition('identity.step_up_target'),
    );

    const rmReq = randomUUID();
    const wrongCredApproval = await mintWithPasskey(c, key, 'identity.step_up.passkey_remove', 'account.passkey.remove', 'other-cred', {
      credentialId: 'other-cred',
      clientRequestId: rmReq,
    });
    await expect(id.webauthn.remove({ credentialId, clientRequestId: rmReq, stepUpApprovalId: wrongCredApproval })).rejects.toMatchObject(
      precondition('identity.step_up_target'),
    );
    await expect(
      unenroll.unenrollPasskey({ credentialId, clientRequestId: rmReq, stepUpApprovalId: wrongCredApproval }),
    ).rejects.toMatchObject(precondition('identity.step_up_target'));

    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [credentialId] });
  });

  // Catches: a thief on a signed-in device changing the password under a security lock, opening it without a fresh second step or before its wait, or moving its end; only a browser walk that no longer runs checked it.
  it('a security lock stops a password change; opening it takes a fresh step-up and the whole wait, and locking again withdraws that', async () => {
    const { userId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, true);
    const lock = createSecurityLockRouter(securityLock, securityStepUp).createCaller(c).securityLock;
    const change = () =>
      auth.changePassword({
        userId,
        sessionId: c.principal!.sid,
        actor: VERIFIED_FACTOR,
        currentPassword: 'correct horse battery staple',
        newPassword: 'another long passphrase entirely',
      });
    const clientRequestId = randomUUID();

    expect(await lock.set()).toMatchObject({ locked: true, unlocksAt: null });
    await expect(change()).rejects.toMatchObject({ code: 'identity.security_locked' });
    await expect(lock.requestUnlock({ clientRequestId })).rejects.toMatchObject(precondition('identity.step_up_required'));
    expect(await lock.read()).toMatchObject({ locked: true, unlocksAt: null });

    const stepUpApprovalId = await mintWithPasskey(
      c,
      key,
      'identity.step_up.security_lock_unlock',
      'account.securityLock.unlock',
      clientRequestId,
      { clientRequestId },
    );
    const asked = await lock.requestUnlock({ clientRequestId, stepUpApprovalId });
    expect(Date.parse(asked.unlocksAt!) - Date.parse(asked.unlockRequestedAt!)).toBe(600_000);
    expect(await new SecurityLock(db.sql, 0).requestUnlock(userId)).toMatchObject({ locked: true, unlocksAt: asked.unlocksAt });
    await expect(change()).rejects.toMatchObject({ code: 'identity.security_locked' });
    expect(await lock.set()).toMatchObject({ locked: true, unlocksAt: null, unlockRequestedAt: null });
    expect(await lock.read()).toMatchObject({ locked: true, unlocksAt: null });

    expect(await new SecurityLock(db.sql, 0).requestUnlock(userId)).toMatchObject({ locked: false });
    await change();
  });

  it('refuses every add/remove passkey and TOTP enrol door with identity.security_locked while a security lock holds, even with valid step-ups', async () => {
    const { userId, credentialId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, true);
    const { id, enroll, unenroll } = callersFor(c);

    const addReq = randomUUID();
    const addApproval = await mintWithPasskey(c, key, 'identity.step_up.passkey_add', 'account.passkey.add', addReq, {
      label: '',
      clientRequestId: addReq,
    });
    const rmReq = randomUUID();
    const rmApproval = await mintWithPasskey(c, key, 'identity.step_up.passkey_remove', 'account.passkey.remove', credentialId, {
      credentialId,
      clientRequestId: rmReq,
    });
    const totpReq = randomUUID();
    const totpApproval = await mintWithPasskey(c, key, 'identity.step_up.totp_add', 'account.totp.add', totpReq, {
      clientRequestId: totpReq,
    });

    const webauthnOpts = await auth.startWebauthnRegistration(userId, VERIFIED_FACTOR);
    const webauthnResp = softAuthenticator().registrationResponse(webauthnOpts.challenge);
    const totpStarted = await auth.startTotpEnrolment(userId, VERIFIED_FACTOR);

    await securityLock.lock(userId, { kind: 'self', userId });

    await expect(id.webauthn.registerOptions({ label: '', clientRequestId: addReq, stepUpApprovalId: addApproval })).rejects.toMatchObject(
      precondition('identity.security_locked'),
    );
    await expect(
      id.webauthn.registerVerify({ ...webauthnResp, label: '', clientRequestId: addReq, stepUpApprovalId: addApproval }),
    ).rejects.toMatchObject(precondition('identity.security_locked'));
    await expect(enroll.beginEnrollPasskey({ label: '', clientRequestId: addReq, stepUpApprovalId: addApproval })).rejects.toMatchObject(
      precondition('identity.security_locked'),
    );
    await expect(
      enroll.enrollPasskey({ ...webauthnResp, label: '', clientRequestId: addReq, stepUpApprovalId: addApproval }),
    ).rejects.toMatchObject(precondition('identity.security_locked'));
    await expect(id.webauthn.remove({ credentialId, clientRequestId: rmReq, stepUpApprovalId: rmApproval })).rejects.toMatchObject(
      precondition('identity.security_locked'),
    );
    await expect(unenroll.unenrollPasskey({ credentialId, clientRequestId: rmReq, stepUpApprovalId: rmApproval })).rejects.toMatchObject(
      precondition('identity.security_locked'),
    );
    await expect(id.totp.enrol({ clientRequestId: totpReq, stepUpApprovalId: totpApproval })).rejects.toMatchObject(
      precondition('identity.security_locked'),
    );
    await expect(
      id.totp.confirm({
        secret: totpStarted.secret,
        code: totp(totpStarted.secret),
        clientRequestId: totpReq,
        stepUpApprovalId: totpApproval,
      }),
    ).rejects.toMatchObject(precondition('identity.security_locked'));

    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [credentialId] });
  });

  it('allows add passkey, enroll TOTP, and remove passkey through all doors once a fresh action-bound step-up is presented, and consumes each once', async () => {
    const { userId, credentialId: firstCredId, key: firstKey } = await accountWithPasskey();
    const c = await sessionCtx(userId, false);
    const { id, enroll, unenroll } = callersFor(c);

    const secondKey = softAuthenticator();
    const addReq1 = randomUUID();
    const addApproval1 = await mintWithPasskey(c, firstKey, 'identity.step_up.passkey_add', 'account.passkey.add', addReq1, {
      label: 'My laptop',
      clientRequestId: addReq1,
    });
    const opts1 = await id.webauthn.registerOptions({ label: 'My laptop', clientRequestId: addReq1, stepUpApprovalId: addApproval1 });
    const reg1 = await id.webauthn.registerVerify({
      ...secondKey.registrationResponse(opts1.challenge),
      label: 'My laptop',
      clientRequestId: addReq1,
      stepUpApprovalId: addApproval1,
    });
    expect(reg1.credentialId).toBe(secondKey.credentialId);
    const [kept] = await db.sql<{ webauthn_creds: { credentialId: string; label?: string }[] }[]>`
      SELECT webauthn_creds FROM users WHERE id = ${userId}`;
    expect(kept?.webauthn_creds.find((one) => one.credentialId === reg1.credentialId)?.label).toBe('My laptop');
    await expect(
      id.webauthn.registerOptions({ label: 'My laptop', clientRequestId: addReq1, stepUpApprovalId: addApproval1 }),
    ).rejects.toMatchObject(precondition('identity.step_up_used'));

    const thirdKey = softAuthenticator();
    const addReq2 = randomUUID();
    const addApproval2 = await mintWithPasskey(c, firstKey, 'identity.step_up.passkey_add', 'account.passkey.add', addReq2, {
      label: 'Backup key',
      clientRequestId: addReq2,
    });
    const opts2 = await enroll.beginEnrollPasskey({ label: 'Backup key', clientRequestId: addReq2, stepUpApprovalId: addApproval2 });
    const reg2 = await enroll.enrollPasskey({
      ...thirdKey.registrationResponse(opts2.challenge),
      label: 'Backup key',
      clientRequestId: addReq2,
      stepUpApprovalId: addApproval2,
    });
    expect(reg2.credentialId).toBe(thirdKey.credentialId);

    const totpReq = randomUUID();
    const totpApproval = await mintWithPasskey(c, firstKey, 'identity.step_up.totp_add', 'account.totp.add', totpReq, {
      clientRequestId: totpReq,
    });
    const started = await id.totp.enrol({ clientRequestId: totpReq, stepUpApprovalId: totpApproval });
    await expect(
      id.totp.confirm({
        secret: started.secret,
        code: totp(started.secret),
        clientRequestId: totpReq,
        stepUpApprovalId: totpApproval,
      }),
    ).resolves.toEqual({ ok: true });

    const rmReq1 = randomUUID();
    const rmApproval1 = await mintWithPasskey(
      c,
      firstKey,
      'identity.step_up.passkey_remove',
      'account.passkey.remove',
      secondKey.credentialId,
      {
        credentialId: secondKey.credentialId,
        clientRequestId: rmReq1,
      },
    );
    await expect(
      id.webauthn.remove({ credentialId: secondKey.credentialId, clientRequestId: rmReq1, stepUpApprovalId: rmApproval1 }),
    ).resolves.toEqual({ removed: true });

    const rmReq2 = randomUUID();
    const rmApproval2 = await mintWithPasskey(
      c,
      firstKey,
      'identity.step_up.passkey_remove',
      'account.passkey.remove',
      thirdKey.credentialId,
      {
        credentialId: thirdKey.credentialId,
        clientRequestId: rmReq2,
      },
    );
    await expect(
      unenroll.unenrollPasskey({ credentialId: thirdKey.credentialId, clientRequestId: rmReq2, stepUpApprovalId: rmApproval2 }),
    ).resolves.toMatchObject({ credentialId: thirdKey.credentialId, remaining: 1 });

    expect(await stateOf(userId)).toEqual({ totp: true, credIds: [firstCredId] });
  });

  // Catches: a new add-factor door that checks only the security lock, letting a factorless self-frozen session enrol a factor and lift its own freeze; the freeze lives in its own table, so no type or other test ties it to these doors.
  it('refuses adding a passkey or authenticator app on a self-frozen account, even one begun before the freeze (#15476)', async () => {
    const { userId } = await register();
    const { id, enroll } = callersFor(await sessionCtx(userId, false));
    const key = softAuthenticator();
    const begun = await enroll.beginEnrollPasskey();
    const webauthnOpts = await auth.startWebauthnRegistration(userId, FIRST_FACTOR);
    const totpStarted = await id.totp.enrol();

    await db.sql`INSERT INTO account_self_freezes (user_id, reason) VALUES (${userId}, 'compromise')`;
    const frozenSelf = { code: 'FORBIDDEN', cause: { code: 'identity.account_frozen_self' } };

    await expect(enroll.beginEnrollPasskey()).rejects.toMatchObject(frozenSelf);
    await expect(enroll.enrollPasskey(key.registrationResponse(begun.challenge))).rejects.toMatchObject(frozenSelf);
    await expect(id.webauthn.registerOptions()).rejects.toMatchObject(frozenSelf);
    await expect(id.webauthn.registerVerify(softAuthenticator().registrationResponse(webauthnOpts.challenge))).rejects.toMatchObject(
      frozenSelf,
    );
    await expect(id.totp.enrol()).rejects.toMatchObject(frozenSelf);
    await expect(id.totp.confirm({ secret: totpStarted.secret, code: totp(totpStarted.secret) })).rejects.toMatchObject(frozenSelf);
    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [] });
  });

  it('keeps first-factor enrolment allowed without step-up when unlocked, and refuses it while locked', async () => {
    const a = await register();
    const aCallers = callersFor(await sessionCtx(a.userId, false));
    const started = await aCallers.id.totp.enrol();
    await expect(aCallers.id.totp.confirm({ secret: started.secret, code: totp(started.secret) })).resolves.toEqual({ ok: true });
    expect(await stateOf(a.userId)).toEqual({ totp: true, credIds: [] });

    const b = await register();
    const bCallers = callersFor(await sessionCtx(b.userId, false));
    const key = softAuthenticator();
    const opts = await bCallers.enroll.beginEnrollPasskey();
    await expect(bCallers.enroll.enrollPasskey(key.registrationResponse(opts.challenge))).resolves.toEqual({
      credentialId: key.credentialId,
    });
    expect(await stateOf(b.userId)).toEqual({ totp: false, credIds: [key.credentialId] });

    const locked = await register();
    await securityLock.lock(locked.userId, { kind: 'self', userId: locked.userId });
    const lCallers = callersFor(await sessionCtx(locked.userId, false));
    await expect(lCallers.id.totp.enrol()).rejects.toMatchObject(precondition('identity.security_locked'));
    await expect(lCallers.id.webauthn.registerOptions()).rejects.toMatchObject(precondition('identity.security_locked'));
    await expect(lCallers.enroll.beginEnrollPasskey()).rejects.toMatchObject(precondition('identity.security_locked'));
    expect(await stateOf(locked.userId)).toEqual({ totp: false, credIds: [] });
  });
}
