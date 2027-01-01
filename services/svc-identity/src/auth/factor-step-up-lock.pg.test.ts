import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { describe, expect, it, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context, SamePersonActionType } from '@intafaced/contracts';
import { doorForScope } from '@intafaced/contracts/customer-step-up';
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
import { createStepUpRouter } from '../step-up-router.js';
import { createSecurityLockRouter } from '../security-lock-router.js';
import { totp } from './totp.js';
import { TotpLifecycle } from './totp-lifecycle.js';
import { SqlPendingTotpEnrolmentStore } from './pending-totp-store.js';
import { setPasskeyPurposes, setPasskeySecondStep } from './passkey-manage.js';
import { createPasskeyManageRouter } from '../passkey-manage-router.js';
import { createTotpLifecycleRouter } from '../totp-lifecycle-router.js';
import { EmailChange } from '../account/email-change.js';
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
  const totpKey = randomBytes(32);
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKey.toString('base64'), undefined, undefined, 25);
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
    const { id } = callersFor(await sessionCtx(userId, true));

    const webauthnOpts = await auth.startWebauthnRegistration(userId, VERIFIED_FACTOR);
    const webauthnResp = softAuthenticator().registrationResponse(webauthnOpts.challenge);
    const totpStarted = await auth.startTotpEnrolment(userId, VERIFIED_FACTOR);

    await expect(id.webauthn.registerOptions()).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.webauthn.registerVerify(webauthnResp)).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.webauthn.remove({ credentialId })).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.totp.enrol()).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(id.totp.confirm({ secret: totpStarted.secret, code: totp(totpStarted.secret) })).rejects.toMatchObject(
      precondition('identity.step_up_required'),
    );

    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [credentialId] });
  });

  it('refuses wrong-scope and wrong-target step-ups without modifying factors', async () => {
    const { userId, credentialId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, true);
    const { id } = callersFor(c);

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

    expect(await stateOf(userId)).toEqual({ totp: false, credIds: [credentialId] });
  });

  // Catches: somebody with a passkey who signed in with their password told to "sign in yourself" (#22114), or a password changed without a proof of their own, for this change, used once.
  it('changes the password of a sign-in without a second step only with a fresh proof for exactly that', async () => {
    const { userId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, false);
    const { id } = callersFor(c);
    const old = 'correct horse battery staple';
    const change = (ask: string, stepUpApprovalId?: string, currentPassword = old, newPassword = 'another long passphrase entirely') =>
      id.auth.changePassword({ currentPassword, newPassword, ...(stepUpApprovalId ? { clientRequestId: ask, stepUpApprovalId } : {}) });
    const mint = (who: Context, with_: ReturnType<typeof softAuthenticator>, ask: string) =>
      mintWithPasskey(who, with_, 'identity.step_up.password_change_with_second_factor', 'account.password.change', ask, {
        clientRequestId: ask,
      });
    const hash = async () => (await db.sql<Array<{ password_hash: string }>>`SELECT password_hash FROM users WHERE id = ${userId}`)[0];
    const before = await hash();
    const ask = randomUUID();

    await expect(change(ask)).rejects.toMatchObject(precondition('identity.step_up_required'));
    await expect(change(ask, undefined, 'not the password')).rejects.toMatchObject(precondition('identity.step_up_required'));

    const forAnother = await mintWithPasskey(c, key, 'identity.step_up.totp_add', 'account.totp.add', ask, { clientRequestId: ask });
    await expect(change(ask, forAnother)).rejects.toMatchObject(precondition('identity.step_up_target'));
    const other = await accountWithPasskey();
    const theirs = await mint(await sessionCtx(other.userId, false), other.key, ask);
    await expect(change(ask, theirs)).rejects.toMatchObject(precondition('identity.step_up_not_yours'));
    const elsewhere = await mint(await sessionCtx(userId, false), key, ask);
    await expect(change(ask, elsewhere)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(await hash()).toEqual(before);

    const mine = await mint(c, key, ask);
    await expect(change(randomUUID(), mine)).rejects.toMatchObject(precondition('identity.step_up_target'));
    await expect(change(ask, mine, 'not the password')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'auth.invalid_credentials' },
    });
    expect(await hash()).toEqual(before);
    await expect(change(ask, mine)).resolves.toEqual({ ok: true });
    const after = await hash();
    expect(after).not.toEqual(before);
    await expect(change(ask, mine, 'another long passphrase entirely', 'a third long passphrase entirely')).rejects.toMatchObject(
      precondition('identity.step_up_used'),
    );
    expect(await hash()).toEqual(after);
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
    const { id } = callersFor(c);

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
    await expect(id.webauthn.remove({ credentialId, clientRequestId: rmReq, stepUpApprovalId: rmApproval })).rejects.toMatchObject(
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

  // Catches: a change to an authenticator, a passkey or the e-mail address that goes through although the owner or support has locked every change to signing in, or the owner has frozen the account.
  it('changes no authenticator, recovery code, passkey or e-mail address while a security lock or a freeze of the owner holds', async () => {
    const { userId, credentialId, key } = await accountWithPasskey();
    const c = await sessionCtx(userId, true);
    const started = await auth.startTotpEnrolment(userId, VERIFIED_FACTOR);
    await auth.confirmTotpEnrolment(userId, VERIFIED_FACTOR, started.secret, totp(started.secret));
    const lifecycle = new TotpLifecycle({ sql: db.sql, key: totpKey, pending: new SqlPendingTotpEnrolmentStore(db.sql) });
    const mfa = createTotpLifecycleRouter(lifecycle, securityStepUp).createCaller(c).totpManage;
    const passkeys = createPasskeyManageRouter(db.sql, securityStepUp).createCaller(c);
    const mailed: string[] = [];
    const email = new EmailChange({
      sql: db.sql,
      approvals: { consume: async () => undefined },
      mail: { send: async (m) => void mailed.push(m.code) },
      ttlSeconds: 600,
      maxAttempts: 3,
      now: () => new Date(),
      log: { warn() {} },
    });
    const mine = { userId, sessionId: c.principal!.sid };
    await email.begin({ ...mine, newEmail: 'moved@example.com', stepUpApprovalId: 'approval' });
    const fresh = await lifecycle.replaceStart(userId);
    const all = async () =>
      (
        await db.sql`SELECT email, totp_secret, recovery_code_hashes, webauthn_creds->0->'purposes' AS purposes, passkey_second_step
          FROM users WHERE id = ${userId}`
      )[0];
    const before = await all();

    const proved = async (scope: SamePersonActionType, fields: Record<string, string>) => {
      const clientRequestId = randomUUID();
      const signed: Record<string, string> = { ...fields, clientRequestId };
      const door = doorForScope(scope)!;
      const target = signed[door.targetField ?? ''] ?? '';
      return { clientRequestId, stepUpApprovalId: await mintWithPasskey(c, key, scope, door.purpose, target, signed) };
    };
    const codes = await proved('identity.step_up.recovery_codes_regenerate', {});
    const off = await proved('identity.step_up.totp_disable', {});
    const other = await proved('identity.step_up.totp_replace', {});
    const purposes = await proved('identity.step_up.passkey_purposes', { credentialId, purposes: 'signin' });
    const second = await proved('identity.step_up.passkey_second_step', { on: 'on' });
    const doors: Record<string, () => Promise<unknown>> = {
      'new recovery codes': () => mfa.newRecoveryCodes(codes),
      'authenticator off': () => mfa.disable({ ...off, code: totp(started.secret) }),
      'another authenticator, begun': () => mfa.replaceStart(),
      'another authenticator, confirmed': () =>
        mfa.replaceConfirm({ ...other, secret: fresh.secret, newCode: totp(fresh.secret), currentCode: totp(started.secret) }),
      'what a passkey is for': () => passkeys.setPasskeyPurposes({ ...purposes, credentialId, purposes: 'signin' }),
      'passkey as second step': () => passkeys.setPasskeySecondStep({ ...second, on: true }),
    };
    const addresses: Record<string, () => Promise<unknown>> = {
      'another address, begun': () => email.begin({ ...mine, newEmail: 'elsewhere@example.com', stepUpApprovalId: 'approval' }),
      'another address, confirmed': () => email.confirm({ ...mine, code: mailed[0]! }),
    };

    await securityLock.lock(userId, { kind: 'support', userId });
    for (const [door, knock] of Object.entries(doors))
      await expect(knock(), door).rejects.toMatchObject(precondition('identity.security_locked'));
    for (const [door, knock] of Object.entries(addresses))
      await expect(knock(), door).rejects.toMatchObject({ code: 'identity.security_locked' });
    expect(await all()).toEqual(before);

    await db.sql`DELETE FROM account_security_locks WHERE user_id = ${userId}`;
    await db.sql`INSERT INTO account_self_freezes (user_id, reason) VALUES (${userId}, 'compromise')`;
    for (const [door, change] of Object.entries({
      'new recovery codes': () => lifecycle.renewRecoveryCodes(userId),
      'authenticator off': () => lifecycle.disable(userId, totp(started.secret)),
      'another authenticator, begun': () => lifecycle.replaceStart(userId),
      'what a passkey is for': () => setPasskeyPurposes(db.sql, userId, credentialId, ['signin']),
      'passkey as second step': () => setPasskeySecondStep(db.sql, userId, true),
    }))
      await expect(change(), door).rejects.toMatchObject({ code: 'identity.account_frozen_self' });
    expect(await all()).toEqual(before);

    await db.sql`DELETE FROM account_self_freezes WHERE user_id = ${userId}`;
    await email.confirm({ ...mine, code: mailed[0]! });
    await expect(setPasskeySecondStep(db.sql, userId, true)).resolves.toBe(true);
  });

  // Catches: a new add-factor door that checks only the security lock, letting a factorless self-frozen session enrol a factor and lift its own freeze; the freeze lives in its own table, so no type or other test ties it to these doors.
  it('refuses adding a passkey or authenticator app on a self-frozen account, even one begun before the freeze (#15476)', async () => {
    const { userId } = await register();
    const { id } = callersFor(await sessionCtx(userId, false));
    const webauthnOpts = await auth.startWebauthnRegistration(userId, FIRST_FACTOR);
    const totpStarted = await id.totp.enrol();

    await db.sql`INSERT INTO account_self_freezes (user_id, reason) VALUES (${userId}, 'compromise')`;
    const frozenSelf = { code: 'FORBIDDEN', cause: { code: 'identity.account_frozen_self' } };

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
    const opts = await bCallers.id.webauthn.registerOptions();
    await expect(bCallers.id.webauthn.registerVerify(key.registrationResponse(opts.challenge))).resolves.toEqual({
      credentialId: key.credentialId,
    });
    expect(await stateOf(b.userId)).toEqual({ totp: false, credIds: [key.credentialId] });

    const locked = await register();
    await securityLock.lock(locked.userId, { kind: 'self', userId: locked.userId });
    const lCallers = callersFor(await sessionCtx(locked.userId, false));
    await expect(lCallers.id.totp.enrol()).rejects.toMatchObject(precondition('identity.security_locked'));
    await expect(lCallers.id.webauthn.registerOptions()).rejects.toMatchObject(precondition('identity.security_locked'));
    expect(await stateOf(locked.userId)).toEqual({ totp: false, credIds: [] });
  });
}
