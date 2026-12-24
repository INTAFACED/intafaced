import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@intafaced/auth';
import { doorForScope } from '@intafaced/contracts/customer-step-up';
import type { Context, SamePersonActionType } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthService } from './auth-service.js';
import { CustomerStepUpService } from './customer-step-up.js';
import { SqlCustomerStepUpStore } from './customer-step-up-store.js';
import { SecurityStepUp, type SecurityStepUpPrincipal } from './security-step-up.js';
import { totp } from './totp.js';
import { MemoryPendingTotpEnrolmentStore } from './pending-totp-store.js';
import { TotpLifecycle } from './totp-lifecycle.js';
import { createTotpLifecycleRouter } from '../totp-lifecycle-router.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createStepUpRouter } from '../step-up-router.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const REMOVE = 'identity.step_up.passkey_remove' as const;
const ADD = 'identity.step_up.passkey_add' as const;

const tokenConfig = {
  secret: 'an-identity-security-step-up-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

function totpNext(secret: string): string {
  const step = 30;
  const counter = Math.floor(Math.floor(Date.now() / 1000) / step);
  return totp(secret, { at: new Date((counter + 1) * step * 1000) });
}

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

if (!(await postgresAvailable(URL))) {
  describe.skip('security step-up guard (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_security_step_up',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const TOTP_KEY = randomBytes(32);
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, TOTP_KEY.toString('base64'), undefined, undefined, 25);
  await rank.seedTiers();

  let clockMs = Date.now();
  const clock = () => new Date(clockMs);
  const store = new SqlCustomerStepUpStore(db.sql);
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), { ttlSeconds: 60 }, clock, (row, at) =>
    store.auditConsumed({ ...row, at }),
  );
  const api = createStepUpRouter(new CustomerStepUpService(db.sql, store, auth, clock));
  const guard = new SecurityStepUp({
    sql: db.sql,
    approvals,
    secondFactor: (userId) => auth.customerStepUpMaterial(userId, 'security_change'),
  });

  let n = 0;
  const unique = () => `ssu${process.pid}${++n}`;

  beforeEach(async () => {
    clockMs = Date.now();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  async function ctxOf(accessToken: string): Promise<Context> {
    return { principal: await verifyAccessToken(accessToken, tokenConfig), service: null, region: 'DE', requestId: 'req-security-step-up' };
  }

  async function newUser(withTotp = true) {
    const handle = unique();
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    let secret = '';
    let recoveryCodes: string[] = [];
    if (withTotp) {
      const started = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(session.userId, PASSWORD_SESSION, started.secret, totp(started.secret));
      secret = started.secret;
      recoveryCodes = started.recoveryCodes;
    }
    const principal: SecurityStepUpPrincipal = { userId: session.userId, sid: session.sessionId };
    return { session, secret, recoveryCodes, principal };
  }

  async function mint(
    user: Awaited<ReturnType<typeof newUser>>,
    scope: SamePersonActionType,
    purpose: string,
    fields: Record<string, string>,
    target: string,
  ) {
    const caller = api.createCaller(await ctxOf(user.session.accessToken));
    const begun = await caller.stepUp.begin({ scope, purpose, target, fields });
    const done = await caller.stepUp.complete({ challengeId: begun.challengeId, totpCode: totpNext(user.secret) });
    return done.stepUpApprovalId;
  }

  const removeFields = { credentialId: 'cred-1', clientRequestId: 'req-1' };
  const mintRemove = (user: Awaited<ReturnType<typeof newUser>>, fields = removeFields) =>
    mint(user, REMOVE, 'account.passkey.remove', fields, fields.credentialId);

  describe('SecurityStepUp.require', () => {
    it('spends one approval once, and a second use is already used', async () => {
      const user = await newUser();
      const approvalId = await mintRemove(user);
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).resolves.toBeUndefined();
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_used',
      });
    });

    it('does not spend an approval minted for another action or other field values', async () => {
      const user = await newUser();
      const approvalId = await mintRemove(user);
      await expect(guard.require(user.principal, ADD, { label: 'Phone', clientRequestId: 'req-1' }, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_target',
      });
      await expect(
        guard.require(user.principal, REMOVE, { credentialId: 'cred-2', clientRequestId: 'req-1' }, approvalId),
      ).rejects.toMatchObject({ code: 'identity.step_up_target' });
      await expect(guard.require(user.principal, REMOVE, { credentialId: 'cred-1' }, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_target',
      });
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).resolves.toBeUndefined();
    });

    it('says another person’s approval is not theirs, and another session’s too', async () => {
      const owner = await newUser();
      const other = await newUser();
      const approvalId = await mintRemove(owner);
      await expect(guard.require(other.principal, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_not_yours',
      });
      await expect(
        guard.require({ userId: owner.principal.userId, sid: '22222222-2222-4222-8222-222222222222' }, REMOVE, removeFields, approvalId),
      ).rejects.toMatchObject({ code: 'identity.step_up_not_yours' });
      await expect(guard.require(owner.principal, REMOVE, removeFields, approvalId)).resolves.toBeUndefined();
    });

    it('refuses an API key and a sub-account before touching the approval', async () => {
      const user = await newUser();
      const approvalId = await mintRemove(user);
      await expect(guard.require({ ...user.principal, kid: 'key-1' }, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.delegated_refused',
      });
      await expect(
        guard.require({ ...user.principal, sub_account: '33333333-3333-4333-8333-333333333333' }, REMOVE, removeFields, approvalId),
      ).rejects.toMatchObject({ code: 'identity.delegated_refused' });
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).resolves.toBeUndefined();
    });

    it('refuses an approval that expired between complete and the call', async () => {
      const user = await newUser();
      const approvalId = await mintRemove(user);
      clockMs += 301_000;
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_expired',
      });
    });
  });

  describe('a recovery code in place of the app (J-identity-05 #4)', () => {
    const begin = async (
      user: Awaited<ReturnType<typeof newUser>>,
      scope: SamePersonActionType,
      purpose: string,
      fields: Record<string, string> = { clientRequestId: 'req-lost-phone' },
      target = fields.clientRequestId!,
    ) => {
      const caller = api.createCaller(await ctxOf(user.session.accessToken));
      return { caller, begun: await caller.stepUp.begin({ scope, purpose, target, fields }) };
    };
    const left = async (userId: string) =>
      (await db.sql<Array<{ n: number }>>`SELECT jsonb_array_length(recovery_code_hashes) AS n FROM users WHERE id = ${userId}`)[0]!.n;

    it('never confirms anything but the authenticator itself, and spends nothing when refused', async () => {
      const user = await newUser();
      const before = await left(user.session.userId);
      const { caller, begun } = await begin(user, REMOVE, 'account.passkey.remove', removeFields, removeFields.credentialId);
      await expect(caller.stepUp.complete({ challengeId: begun.challengeId, recoveryCode: user.recoveryCodes[0]! })).rejects.toMatchObject({
        cause: { code: 'auth.mfa_invalid' },
      });
      expect(await left(user.session.userId)).toBe(before);
    });
  });

  describe('SecurityStepUp.assertHeld', () => {
    it('refuses no approval, an unknown one, other values, another scope, another session and another person', async () => {
      const user = await newUser();
      const other = await newUser();
      const approvalId = await mintRemove(user);
      await expect(guard.assertHeld(user.principal, REMOVE, removeFields, undefined)).rejects.toMatchObject({
        code: 'identity.step_up_required',
      });
      await expect(guard.assertHeld(user.principal, REMOVE, removeFields, 'appr_made_up')).rejects.toMatchObject({
        code: 'identity.step_up_required',
      });
      await expect(
        guard.assertHeld(user.principal, REMOVE, { credentialId: 'cred-2', clientRequestId: 'req-1' }, approvalId),
      ).rejects.toMatchObject({ code: 'identity.step_up_target' });
      await expect(guard.assertHeld(user.principal, ADD, { label: 'Phone', clientRequestId: 'req-1' }, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_target',
      });
      await expect(guard.assertHeld({ ...user.principal, sid: 'another-session' }, REMOVE, removeFields, approvalId)).rejects.toMatchObject(
        {
          code: 'identity.step_up_not_yours',
        },
      );
      await expect(guard.assertHeld(other.principal, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.step_up_not_yours',
      });
      await expect(guard.assertHeld({ ...user.principal, kid: 'key-1' }, REMOVE, removeFields, approvalId)).rejects.toMatchObject({
        code: 'identity.delegated_refused',
      });
      await expect(guard.require(user.principal, REMOVE, removeFields, approvalId)).resolves.toBeUndefined();
    });
  });

  describe('totpManage.replaceStart', () => {
    const REPLACE = 'identity.step_up.totp_replace' as const;
    const lifecycleApi = createTotpLifecycleRouter(
      new TotpLifecycle({ sql: db.sql, key: TOTP_KEY, pending: new MemoryPendingTotpEnrolmentStore() }),
      guard,
    );
    const codeOf = async (p: Promise<unknown>) =>
      p.then(
        () => 'ok',
        (err: { cause?: { code?: string }; code?: string }) => err.cause?.code ?? err.code,
      );
    const mintReplace = (user: Awaited<ReturnType<typeof newUser>>, clientRequestId: string) => {
      const door = doorForScope(REPLACE)!;
      return mint(user, REPLACE, door.purpose, { clientRequestId }, clientRequestId);
    };

    it('a session that signed in without its second factor starts with its unspent confirmation, which the confirm then spends', async () => {
      const user = await newUser();
      const caller = lifecycleApi.createCaller(await ctxOf(user.session.accessToken));
      expect(await codeOf(caller.totpManage.replaceStart())).toBe('identity.step_up_required');
      const approvalId = await mintReplace(user, 'req-replace');
      expect(await codeOf(caller.totpManage.replaceStart({ clientRequestId: 'req-other', stepUpApprovalId: approvalId }))).toBe(
        'identity.step_up_target',
      );
      const started = await caller.totpManage.replaceStart({ clientRequestId: 'req-replace', stepUpApprovalId: approvalId });
      expect(started.secret).toMatch(/^[A-Z2-7]{16,}$/);
      const done = await caller.totpManage.replaceConfirm({
        secret: started.secret,
        newCode: totp(started.secret),
        currentCode: user.recoveryCodes[0]!,
        clientRequestId: 'req-replace',
        stepUpApprovalId: approvalId,
      });
      expect(done.replaced).toBe(true);
      expect(await codeOf(caller.totpManage.replaceStart({ clientRequestId: 'req-replace', stepUpApprovalId: approvalId }))).toBe(
        'identity.step_up_used',
      );
    });

    // Catches: new recovery codes for whoever holds an open page; or the ones from before still opening the account after somebody replaced them because
    // a stranger saw them; or nobody hearing of it.
    it('gives new recovery codes once for one confirmation, ends the ones from before, and the person is told', async () => {
      const CODES = 'identity.step_up.recovery_codes_regenerate' as const,
        user = await newUser(),
        other = await newUser(),
        caller = lifecycleApi.createCaller(await ctxOf(user.session.accessToken)),
        ask = { clientRequestId: 'req-codes' };
      expect(await codeOf(caller.totpManage.newRecoveryCodes(ask))).toBe('identity.step_up_required');
      const theirs = await mint(other, CODES, doorForScope(CODES)!.purpose, ask, ask.clientRequestId);
      expect(await codeOf(caller.totpManage.newRecoveryCodes({ ...ask, stepUpApprovalId: theirs }))).toBe('identity.step_up_not_yours');
      const stepUpApprovalId = await mint(user, CODES, doorForScope(CODES)!.purpose, ask, ask.clientRequestId);
      const { recoveryCodes } = await caller.totpManage.newRecoveryCodes({ ...ask, stepUpApprovalId });
      expect(new Set(recoveryCodes).size).toBe(10);
      expect(await codeOf(caller.totpManage.newRecoveryCodes({ ...ask, stepUpApprovalId }))).toBe('identity.step_up_used');

      const [log] = await db.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM security_factor_events WHERE user_id = ${user.session.userId} AND change = 'recovery_codes_renewed'`;
      expect(log!.n).toBe(1);
      const lifecycle = new TotpLifecycle({ sql: db.sql, key: TOTP_KEY, pending: new MemoryPendingTotpEnrolmentStore() });
      expect(await codeOf(lifecycle.disable(user.session.userId, user.recoveryCodes[0]!))).toBe('auth.mfa_invalid');
      await expect(lifecycle.disable(user.session.userId, recoveryCodes[0]!)).resolves.toMatchObject({ recoveryCodeSpent: true });
    });
  });
}
