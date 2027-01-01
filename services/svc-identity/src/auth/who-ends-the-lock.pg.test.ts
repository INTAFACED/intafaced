import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { RankService } from '../rank/rank-service.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { createSecurityLockRouter } from '../security-lock-router.js';
import { createSupportRecoveryRouter } from '../support-recovery-router.js';
import { audienceOfApproval } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthError, AuthService } from './auth-service.js';
import { SecurityLock } from './security-lock.js';
import { SecurityStepUp } from './security-step-up.js';
import { freezeWithdrawalsForSupport } from './support-withdrawal-freeze.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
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
const REASON = 'TEST owner called back on the number we know';
const refusal = (code: string) => ({ cause: { code } });

describe.skipIf(!(await postgresAvailable(URL)))('who ends a security lock', async () => {
  const db: TestDb = await createTestDb({
    service: 'identity_who_ends_the_lock',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const webauthn = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthn, randomBytes(32).toString('base64'), undefined, undefined, 25);
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), { ttlSeconds: 600 });
  // Whoever asks has every proof a thief on a signed-in device could have.
  const provesEverything = partial<SecurityStepUp>({ require: async () => undefined });
  const lock = new SecurityLock(db.sql, 0);
  const mailed: string[] = [];

  let n = 0;
  const person = async () => {
    const handle = `wel${process.pid}x${++n}`;
    const { userId } = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple' });
    await db.sql`UPDATE users SET email_verified_at = now() WHERE id = ${userId}`;
    return userId;
  };
  const signedIn = async (userId: string, scopes = SESSION_SCOPES): Promise<Context> => {
    const sid = randomUUID();
    await db.sql`
      INSERT INTO sessions (id, user_id, refresh_hash, family_id, mfa, expires_at)
      VALUES (${sid}, ${userId}, ${randomBytes(32).toString('hex')}, ${randomUUID()}, true, now() + interval '1 day')`;
    const { token } = await issueAccessToken({ userId, sessionId: sid, scopes: [...scopes], tier: 'none', mfa: true }, tokenConfig);
    return { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'req-wel' };
  };
  const staff = async () => {
    const userId = await person();
    return { userId, desk: support(await signedIn(userId, ['admin:write'] as never)) };
  };
  const support = (c: Context) =>
    createSupportRecoveryRouter(() => ({
      sql: db.sql,
      mail: { send: async ({ email }) => void mailed.push(email) },
      linkTtlSeconds: 900,
      subjectKey: 'test-only-flow-subject-key-0123456789abcdef',
      now: () => new Date(),
    })).createCaller(c).supportRecovery;
  const ownerOf = async (userId: string) =>
    createSecurityLockRouter(lock, provesEverything).createCaller(await signedIn(userId)).securityLock;
  const supportLocks = (userId: string, operatorId: string) =>
    freezeWithdrawalsForSupport(lock, { userId, ticketId: randomUUID(), operatorId, reason: 'TEST taken over' });
  const approve = async (
    requesterId: string,
    approverId: string,
    proposal: { actionType: string; targetService: string; targetId: string; expectedVersion: string; payloadHash: string },
  ) => {
    const pending = await approvals.propose(requesterId, { ...proposal, policyVersion: 'v1' });
    return (await approvals.approve(approverId, pending.approvalId, proposal.payloadHash)).approvalId;
  };

  beforeEach(async () => {
    mailed.length = 0;
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  // Catches: whoever sits on a signed-in device opening the lock that support set against them.
  it('a lock that support set is not the owner’s to open, also when the owner had locked and begun to open it', async () => {
    const [userId, operator] = [await person(), await staff()];
    const owner = await ownerOf(userId);
    await supportLocks(userId, operator.userId);
    await expect(owner.requestUnlock({ clientRequestId: 'r1' })).rejects.toMatchObject(refusal('identity.security_lock_by_support'));
    await expect(lock.requestUnlock(userId)).rejects.toMatchObject({ code: 'identity.security_lock_by_support' });
    expect(await owner.set()).toMatchObject({ locked: true, setBy: 'support' });

    const second = await person();
    await new SecurityLock(db.sql, 600).lock(second, { kind: 'self', userId: second });
    await new SecurityLock(db.sql, 600).requestUnlock(second);
    await supportLocks(second, operator.userId);
    expect(await lock.read(second)).toMatchObject({ locked: true, setBy: 'support', unlocksAt: null });
    await expect(lock.requestUnlock(second)).rejects.toMatchObject({ code: 'identity.security_lock_by_support' });
  });

  it('a lock that its owner set is still the owner’s to open', async () => {
    const userId = await person();
    const owner = await ownerOf(userId);
    await owner.set();
    await owner.requestUnlock({ clientRequestId: 'r1' });
    expect(await owner.read()).toMatchObject({ locked: false });
  });

  // Catches: an owner without a passkey who is told to add one first, which their own lock refuses.
  it('whoever locked it with nothing to prove themselves by is sent to support', async () => {
    const userId = await person();
    const stepUp = new SecurityStepUp({
      sql: db.sql,
      approvals: { consume: async () => undefined, check: async () => undefined },
      secondFactor: async () => Promise.reject(new AuthError('no second factor', 'auth.mfa_not_enrolled')),
    });
    const owner = createSecurityLockRouter(lock, stepUp).createCaller(await signedIn(userId)).securityLock;
    await owner.set();
    await expect(owner.requestUnlock({ clientRequestId: 'r1' })).rejects.toMatchObject(refusal('identity.security_lock_nothing_to_prove'));
    expect(await owner.read()).toMatchObject({ locked: true, unlocksAt: null });
  });

  // Catches: one person alone ending a lock, or an approval for one lock, reason or account that ends another.
  it('support ends it only with a second person who approved exactly this, and once', async () => {
    const [userId, a, b] = [await person(), await staff(), await staff()];
    const ask = { userId, reason: REASON };
    await supportLocks(userId, a.userId);
    const earlier = (await a.desk.readLock(ask)).approvalProposal!;
    expect(audienceOfApproval(earlier)).toBe('operator');
    const ends = (approvalId: string, over = {}) => a.desk.endLock({ ...ask, approvalId, ...over });
    const needsSecond = refusal('identity.security_lock_approval_required');

    await expect(ends('none')).rejects.toMatchObject(needsSecond);
    await expect(ends(await approve(a.userId, userId, earlier))).rejects.toMatchObject(needsSecond);
    const good = await approve(a.userId, b.userId, earlier);
    await expect(ends(good, { reason: 'TEST something else' })).rejects.toMatchObject(needsSecond);
    await expect(b.desk.endLock({ ...ask, approvalId: good })).rejects.toMatchObject(needsSecond);
    expect(await lock.read(userId)).toMatchObject({ locked: true });

    expect(await ends(good)).toMatchObject({ lock: { locked: false }, approvalProposal: null });
    expect(await ends(good)).toMatchObject({ lock: { locked: false } });
    expect(
      await db.sql`SELECT state, ended_by, ended_approved_by, end_reason FROM account_security_locks WHERE user_id = ${userId}`,
    ).toEqual([{ state: 'ended', ended_by: a.userId, ended_approved_by: b.userId, end_reason: REASON }]);

    await supportLocks(userId, a.userId);
    await expect(ends(await approve(a.userId, b.userId, earlier))).rejects.toMatchObject(needsSecond);
    expect(await lock.read(userId)).toMatchObject({ locked: true, setBy: 'support' });
  });

  it('nobody without a staff sign-in reads or ends one, and no staff member their own', async () => {
    const [userId, a] = [await person(), await staff()];
    await supportLocks(userId, a.userId);
    const owner = support(await signedIn(userId));
    const ask = { userId, reason: REASON };
    await expect(owner.readLock(ask)).rejects.toMatchObject(refusal('operator.denied'));
    await expect(owner.endLock({ ...ask, approvalId: 'none' })).rejects.toMatchObject(refusal('operator.denied'));
    await expect(a.desk.readLock({ ...ask, userId: a.userId })).rejects.toMatchObject(refusal('operator.denied'));
  });

  // Catches: an owner who locked their sign-in, then lost the phone, and whom nobody can let back in.
  it('whoever locked it and then lost what they prove themselves with gets back in through support', async () => {
    const [userId, a, b] = [await person(), await staff(), await staff()];
    await lock.lock(userId, { kind: 'self', userId });
    const opened = await a.desk.open({ userId, reason: REASON, requestId: 'case-1' });
    const link = async () =>
      a.desk.sendLink({ caseId: opened.caseId, approvalId: await approve(a.userId, b.userId, opened.approvalProposal) });
    await expect(link()).rejects.toMatchObject({ cause: { code: 'identity.security_locked' } });

    const ask = { userId, reason: REASON };
    const { approvalProposal } = await a.desk.readLock(ask);
    await a.desk.endLock({ ...ask, approvalId: await approve(a.userId, b.userId, approvalProposal!) });
    expect(await link()).toMatchObject({ state: 'link_sent' });
  });
});
